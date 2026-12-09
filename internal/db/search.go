package db

import (
	"fmt"
	"strings"
	"time"
)

// chatRetentionCutoffDate returns the earliest UTC date (YYYY-MM-DD) for which Polecat
// DGG chat logs are expected to be available (max of 2025-12-05 and today - 367 days).
func chatRetentionCutoffDate() string {
	cutoff := time.Now().UTC().AddDate(0, 0, -367).Format("2006-01-02")
	if cutoff < "2025-12-05" {
		return "2025-12-05"
	}
	return cutoff
}

// CategoryPresets maps canonical UI/operator category keys to case-insensitive
// LIKE patterns matched against chapters.subject.
var CategoryPresets = map[string][]string{
	"debate":   {"%debate%"},
	"talking":  {"%talking w/%", "%convo w/%", "%talk%"},
	"convo":    {"%talking w/%", "%convo w/%"},
	"research": {"%research%"},
	"watching": {"%watching%"},
	"gaming":   {"%gaming%"},
	"events":   {"%event%"},
	"event":    {"%event%"},
	"callins":  {"%call-in%", "%call in%"},
	"call-ins": {"%call-in%", "%call in%"},
	"drama":    {"%drama%", "%haslop%"},
	"chatting": {"%chatting%"},
	"reading":  {"%reading%"},
	"links":    {"%clicking link%"},
}

type searchScope string

const (
	scopeAll      searchScope = "all"
	scopeTitle    searchScope = "title"
	scopeChapters searchScope = "chapters"
)

type CompiledSearch struct {
	WhereSQL      string
	Args          []any
	NextArgIdx    int
	PositiveTerms []string
	CategoryPats  []string
	HasTextFilter bool
}

// CompileSearchQuery parses an advanced search query (supporting implicit AND, OR,
// parentheses, -negation / NOT, "exact phrases", and inline operators date:, after:,
// before:, cat:/subject:, in:title|chapters) combined with explicit filter params
// into a parameterized SQL WHERE fragment.
func CompileSearchQuery(rawQuery string, params ListVODsParams, startArgIdx int) CompiledSearch {
	res := CompiledSearch{NextArgIdx: startArgIdx}
	addArg := func(v any) string {
		res.Args = append(res.Args, v)
		ph := fmt.Sprintf("$%d", res.NextArgIdx)
		res.NextArgIdx++
		return ph
	}

	var topConds []string

	// Explicit date filters from UI/query params.
	if from := normalizeDateBound(params.DateFrom, false); from != "" {
		topConds = append(topConds, fmt.Sprintf("v.date >= %s", addArg(from)))
	}
	if to := normalizeDateBound(params.DateTo, true); to != "" {
		topConds = append(topConds, fmt.Sprintf("v.date <> '' AND v.date <= %s", addArg(to)))
	}

	// Explicit category chips from UI (OR across selected chips: match any selected category).
	var explicitCatPats []string
	for _, cat := range params.Categories {
		explicitCatPats = append(explicitCatPats, expandCategoryPatterns(cat)...)
	}

	if params.HasChapters {
		topConds = append(topConds, "EXISTS (SELECT 1 FROM chapters c WHERE c.vod_id = v.id)")
	}
	if params.HasChat {
		cutoff := chatRetentionCutoffDate()
		topConds = append(topConds, fmt.Sprintf("(v.date >= %s AND (v.kick_start_ms IS NOT NULL OR v.sheet_start_ms IS NOT NULL OR v.manual_start_ms IS NOT NULL))", addArg(cutoff)))
	}

	// Parse inline search query.
	tokens := tokenizeSearch(rawQuery)
	if len(tokens) > 24 {
		tokens = tokens[:24]
	}

	// Pre-collect top-level positive AND-ed category filters (explicit UI chips + inline cat: operators)
	// so that when combined with text terms (e.g. "cat:debate trump"), text terms match
	// within a chapter of that category rather than an unrelated chapter on the same VOD.
	// Skip inline cat: pre-collection if there is a top-level OR or preceding NOT.
	activeCatPats := append([]string{}, explicitCatPats...)
	hasTopLevelOr := false
	depth := 0
	for _, tok := range tokens {
		if tok.kind == tokLParen {
			depth++
		} else if tok.kind == tokRParen && depth > 0 {
			depth--
		} else if depth == 0 && tok.kind == tokOr {
			hasTopLevelOr = true
			break
		}
	}
	if !hasTopLevelOr {
		depth = 0
		prevNot := false
		for _, tok := range tokens {
			if tok.kind == tokLParen {
				depth++
				prevNot = false
				continue
			}
			if tok.kind == tokRParen {
				if depth > 0 {
					depth--
				}
				prevNot = false
				continue
			}
			if tok.kind == tokNot {
				prevNot = true
				continue
			}
			if depth == 0 && tok.kind == tokWord && !tok.negated && !tok.quoted && !prevNot {
				if idx := strings.IndexByte(tok.val, ':'); idx > 0 {
					op := strings.ToLower(tok.val[:idx])
					if op == "cat" || op == "category" || op == "subject" {
						activeCatPats = append(activeCatPats, expandCategoryPatterns(tok.val[idx+1:])...)
					}
				}
			}
			prevNot = false
		}
	}

	p := &searchParser{
		tokens:        tokens,
		scope:         scopeAll,
		activeCatPats: activeCatPats,
		addArg:        addArg,
		res:           &res,
	}
	if expr := p.parseOr(); expr != "" {
		topConds = append(topConds, expr)
	}

	// If explicit UI categories were selected without any positive text terms,
	// ensure the VOD has at least one chapter in those categories.
	if len(explicitCatPats) > 0 {
		res.CategoryPats = append(res.CategoryPats, explicitCatPats...)
		if !res.HasTextFilter {
			var ors []string
			for _, pat := range explicitCatPats {
				ors = append(ors, fmt.Sprintf("c.subject ILIKE %s", addArg(pat)))
			}
			topConds = append(topConds, fmt.Sprintf("EXISTS (SELECT 1 FROM chapters c WHERE c.vod_id = v.id AND (%s))", strings.Join(ors, " OR ")))
		}
	}

	if len(topConds) > 0 {
		res.WhereSQL = strings.Join(topConds, " AND ")
	}
	return res
}

type tokenKind int

const (
	tokWord tokenKind = iota
	tokLParen
	tokRParen
	tokOr
	tokAnd
	tokNot
)

type searchToken struct {
	kind    tokenKind
	val     string
	quoted  bool
	negated bool
}

func tokenizeSearch(input string) []searchToken {
	var out []searchToken
	n := len(input)
	i := 0
	for i < n {
		for i < n && (input[i] == ' ' || input[i] == '\t' || input[i] == '\n' || input[i] == '\r') {
			i++
		}
		if i >= n {
			break
		}
		switch input[i] {
		case '(':
			out = append(out, searchToken{kind: tokLParen, val: "("})
			i++
			continue
		case ')':
			out = append(out, searchToken{kind: tokRParen, val: ")"})
			i++
			continue
		}

		negated := false
		if input[i] == '-' && i+1 < n && input[i+1] != ' ' && input[i+1] != ')' {
			negated = true
			i++
		}

		if input[i] == '"' {
			i++
			start := i
			for i < n && input[i] != '"' {
				i++
			}
			phrase := strings.TrimSpace(input[start:i])
			if i < n && input[i] == '"' {
				i++
			}
			if phrase != "" {
				out = append(out, searchToken{kind: tokWord, val: phrase, quoted: true, negated: negated})
			}
			continue
		}

		// Read until whitespace or paren; support op:"quoted value" (e.g. cat:"talking w/").
		var b strings.Builder
		quotedVal := false
		for i < n && input[i] != ' ' && input[i] != '\t' && input[i] != '\n' && input[i] != '\r' && input[i] != '(' && input[i] != ')' {
			if input[i] == '"' {
				quotedVal = true
				i++
				for i < n && input[i] != '"' {
					b.WriteByte(input[i])
					i++
				}
				if i < n && input[i] == '"' {
					i++
				}
				continue
			}
			b.WriteByte(input[i])
			i++
		}
		word := b.String()
		if word == "" {
			continue
		}
		if !negated && !quotedVal {
			switch word {
			case "OR":
				out = append(out, searchToken{kind: tokOr, val: "OR"})
				continue
			case "AND":
				out = append(out, searchToken{kind: tokAnd, val: "AND"})
				continue
			case "NOT":
				out = append(out, searchToken{kind: tokNot, val: "NOT"})
				continue
			}
		}
		out = append(out, searchToken{kind: tokWord, val: word, quoted: false, negated: negated})
	}
	return out
}

type searchParser struct {
	tokens        []searchToken
	pos           int
	scope         searchScope
	activeCatPats []string
	addArg        func(any) string
	res           *CompiledSearch
}

func (p *searchParser) peek() (searchToken, bool) {
	if p.pos >= len(p.tokens) {
		return searchToken{}, false
	}
	return p.tokens[p.pos], true
}

func (p *searchParser) next() (searchToken, bool) {
	if p.pos >= len(p.tokens) {
		return searchToken{}, false
	}
	t := p.tokens[p.pos]
	p.pos++
	return t, true
}

func (p *searchParser) parseOr() string {
	left := p.parseAnd()
	var parts []string
	if left != "" {
		parts = append(parts, left)
	}
	for {
		tok, ok := p.peek()
		if !ok || tok.kind != tokOr {
			break
		}
		p.next()
		right := p.parseAnd()
		if right != "" {
			parts = append(parts, right)
		}
	}
	if len(parts) == 0 {
		return ""
	}
	if len(parts) == 1 {
		return parts[0]
	}
	return "(" + strings.Join(parts, " OR ") + ")"
}

func (p *searchParser) parseAnd() string {
	var parts []string
	for {
		tok, ok := p.peek()
		if !ok || tok.kind == tokRParen || tok.kind == tokOr {
			break
		}
		if tok.kind == tokAnd {
			p.next()
			continue
		}
		part := p.parseUnary()
		if part != "" {
			parts = append(parts, part)
		}
	}
	if len(parts) == 0 {
		return ""
	}
	if len(parts) == 1 {
		return parts[0]
	}
	return "(" + strings.Join(parts, " AND ") + ")"
}

func (p *searchParser) parseUnary() string {
	tok, ok := p.peek()
	if !ok {
		return ""
	}
	if tok.kind == tokNot {
		p.next()
		inner := p.parseUnary()
		if inner == "" {
			return ""
		}
		return "NOT (" + inner + ")"
	}
	if tok.kind == tokLParen {
		p.next()
		inner := p.parseOr()
		if closeTok, ok := p.peek(); ok && closeTok.kind == tokRParen {
			p.next()
		}
		return inner
	}
	p.next()
	return p.compileLeaf(tok)
}

func (p *searchParser) compileLeaf(tok searchToken) string {
	if tok.kind != tokWord || tok.val == "" {
		return ""
	}

	// Check inline operators (key:value) unless the entire token was a quoted phrase.
	if !tok.quoted {
		if idx := strings.IndexByte(tok.val, ':'); idx > 0 {
			op := strings.ToLower(tok.val[:idx])
			val := strings.TrimSpace(tok.val[idx+1:])
			switch op {
			case "has":
				switch strings.ToLower(val) {
				case "chat":
					cutoff := chatRetentionCutoffDate()
					expr := fmt.Sprintf("(v.date >= %s AND (v.kick_start_ms IS NOT NULL OR v.sheet_start_ms IS NOT NULL OR v.manual_start_ms IS NOT NULL))", p.addArg(cutoff))
					if tok.negated {
						return "NOT (" + expr + ")"
					}
					return expr
				case "chapters", "chapter":
					expr := "EXISTS (SELECT 1 FROM chapters c WHERE c.vod_id = v.id)"
					if tok.negated {
						return "NOT (" + expr + ")"
					}
					return expr
				}
				return ""
			case "in":
				switch strings.ToLower(val) {
				case "title":
					p.scope = scopeTitle
				case "chapters", "chapter":
					p.scope = scopeChapters
				default:
					p.scope = scopeAll
				}
				return ""
			case "after", "from":
				if bound := normalizeDateBound(val, false); bound != "" {
					expr := fmt.Sprintf("v.date >= %s", p.addArg(bound))
					if tok.negated {
						return "NOT (" + expr + ")"
					}
					return expr
				}
				return ""
			case "before", "to":
				if bound := normalizeDateBound(val, true); bound != "" {
					expr := fmt.Sprintf("(v.date <> '' AND v.date <= %s)", p.addArg(bound))
					if tok.negated {
						return "NOT (" + expr + ")"
					}
					return expr
				}
				return ""
			case "date":
				if val != "" {
					expr := fmt.Sprintf("v.date LIKE %s", p.addArg(val+"%"))
					if tok.negated {
						return "NOT (" + expr + ")"
					}
					return expr
				}
				return ""
			case "cat", "category", "subject":
				pats := expandCategoryPatterns(val)
				if len(pats) == 0 {
					return ""
				}
				var ors []string
				for _, pat := range pats {
					ors = append(ors, fmt.Sprintf("c.subject ILIKE %s", p.addArg(pat)))
				}
				expr := fmt.Sprintf("EXISTS (SELECT 1 FROM chapters c WHERE c.vod_id = v.id AND (%s))", strings.Join(ors, " OR "))
				if tok.negated {
					return "NOT (" + expr + ")"
				}
				p.res.CategoryPats = append(p.res.CategoryPats, pats...)
				return expr
			}
		}
	}

	like := "%" + tok.val + "%"
	var expr string
	switch p.scope {
	case scopeTitle:
		ph := p.addArg(like)
		expr = fmt.Sprintf("(v.title ILIKE %s OR v.date ILIKE %s)", ph, ph)
	case scopeChapters:
		ph := p.addArg(like)
		if !tok.negated && len(p.activeCatPats) > 0 {
			var catOrs []string
			for _, pat := range p.activeCatPats {
				catOrs = append(catOrs, fmt.Sprintf("c.subject ILIKE %s", p.addArg(pat)))
			}
			expr = fmt.Sprintf("EXISTS (SELECT 1 FROM chapters c WHERE c.vod_id = v.id AND (%s) AND (c.topic ILIKE %s OR c.subject ILIKE %s))", strings.Join(catOrs, " OR "), ph, ph)
		} else {
			expr = fmt.Sprintf("EXISTS (SELECT 1 FROM chapters c WHERE c.vod_id = v.id AND (c.topic ILIKE %s OR c.subject ILIKE %s))", ph, ph)
		}
	default:
		ph := p.addArg(like)
		if !tok.negated && len(p.activeCatPats) > 0 {
			// When a positive category filter is active (e.g. "cat:debate trump"), require the
			// chapter matching the term to also be in the requested category so unrelated chapters
			// on the same VOD don't cause false positives.
			var catOrs []string
			for _, pat := range p.activeCatPats {
				catOrs = append(catOrs, fmt.Sprintf("c.subject ILIKE %s", p.addArg(pat)))
			}
			expr = fmt.Sprintf("EXISTS (SELECT 1 FROM chapters c WHERE c.vod_id = v.id AND (%s) AND (c.topic ILIKE %s OR c.subject ILIKE %s))", strings.Join(catOrs, " OR "), ph, ph)
		} else {
			expr = fmt.Sprintf("(v.title ILIKE %s OR v.date ILIKE %s OR EXISTS (SELECT 1 FROM chapters c WHERE c.vod_id = v.id AND (c.topic ILIKE %s OR c.subject ILIKE %s)))", ph, ph, ph, ph)
		}
	}

	if tok.negated {
		return "NOT (" + expr + ")"
	}
	p.res.HasTextFilter = true
	p.res.PositiveTerms = append(p.res.PositiveTerms, tok.val)
	return expr
}

func expandCategoryPatterns(raw string) []string {
	k := strings.ToLower(strings.TrimSpace(raw))
	if k == "" {
		return nil
	}
	if pats, ok := CategoryPresets[k]; ok {
		return pats
	}
	return []string{"%" + k + "%"}
}

func normalizeDateBound(raw string, isUpper bool) string {
	s := strings.TrimSpace(raw)
	if len(s) == 4 && isAllDigits(s) {
		if isUpper {
			return s + "-12-31"
		}
		return s + "-01-01"
	}
	if len(s) == 7 && s[4] == '-' && isAllDigits(s[:4]) && isAllDigits(s[5:7]) {
		if isUpper {
			return s + "-31"
		}
		return s + "-01"
	}
	if len(s) == 10 && s[4] == '-' && s[7] == '-' && isAllDigits(s[:4]) && isAllDigits(s[5:7]) && isAllDigits(s[8:10]) {
		return s
	}
	return ""
}

func isAllDigits(s string) bool {
	if s == "" {
		return false
	}
	for i := 0; i < len(s); i++ {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	return true
}
