package db

import (
	"strings"
	"testing"
)

func TestCompileSearchQueryOperators(t *testing.T) {
	// 1. Implicit AND + negation + exact phrase
	c := CompileSearchQuery(`"ben shapiro" debate -gaming`, ListVODsParams{}, 1)
	if !strings.Contains(c.WhereSQL, "AND NOT (") {
		t.Fatalf("expected AND NOT in SQL, got: %s", c.WhereSQL)
	}
	if len(c.PositiveTerms) != 2 || c.PositiveTerms[0] != "ben shapiro" || c.PositiveTerms[1] != "debate" {
		t.Fatalf("unexpected positive terms: %+v", c.PositiveTerms)
	}
	if len(c.Args) != 3 || c.Args[0] != "%ben shapiro%" || c.Args[1] != "%debate%" || c.Args[2] != "%gaming%" {
		t.Fatalf("unexpected args: %+v", c.Args)
	}

	// 2. OR with grouping
	c2 := CompileSearchQuery(`debate (hasan OR vaush)`, ListVODsParams{}, 1)
	if !strings.Contains(c2.WhereSQL, " OR ") || !strings.Contains(c2.WhereSQL, " AND ") {
		t.Fatalf("expected grouped AND + OR SQL, got: %s", c2.WhereSQL)
	}
	if len(c2.PositiveTerms) != 3 {
		t.Fatalf("expected 3 positive terms, got %+v", c2.PositiveTerms)
	}

	// 3. Inline date + category + scope operators
	c3 := CompileSearchQuery(`after:2025 before:2025-06 cat:talking in:title trump`, ListVODsParams{}, 1)
	if !strings.Contains(c3.WhereSQL, "v.date >= $1") || !strings.Contains(c3.WhereSQL, "v.date <= $2") {
		t.Fatalf("expected date bounds, got: %s", c3.WhereSQL)
	}
	if c3.Args[0] != "2025-01-01" || c3.Args[1] != "2025-06-31" {
		t.Fatalf("unexpected date args: %+v", c3.Args[:2])
	}
	if len(c3.CategoryPats) == 0 {
		t.Fatalf("expected category patterns for cat:talking")
	}
	// in:title should only search v.title / v.date, not chapters for "trump"
	if strings.Count(c3.WhereSQL, "c.topic ILIKE") != 0 {
		t.Fatalf("in:title should not match c.topic: %s", c3.WhereSQL)
	}

	// 4. Explicit filter params (DateFrom, DateTo, Categories, HasChapters)
	c4 := CompileSearchQuery("", ListVODsParams{
		DateFrom:    "2024-01-01",
		DateTo:      "2024-12-31",
		Categories:  []string{"debate"},
		HasChapters: true,
	}, 1)
	if !strings.Contains(c4.WhereSQL, "v.date >= $1") || !strings.Contains(c4.WhereSQL, "v.date <= $2") || !strings.Contains(c4.WhereSQL, "c.subject ILIKE $3") {
		t.Fatalf("unexpected explicit filter SQL: %s", c4.WhereSQL)
	}
}
