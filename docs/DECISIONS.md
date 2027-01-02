# Decisions

Reasons come from code, docs, commit messages or the owner, named in each entry. `ASK OWNER` means that no reason is recorded.

## D-001: Custom URLs are not saved
Date: 2026-12-04 | Status: Accepted
Decision: A custom URL is resolved for one viewing. It is not added to the library and its playback progress is not saved (`351b296`, README "Progress and preferences").
Why: Saving them was never a wanted or planned feature (owner, 2026-12-30).
Rejected: Storing custom URLs as library entries, which the app did before `351b296`, for the same reason.
Consequences: The server must not write custom URLs to the database. `WatchPage.tsx` skips progress, chapters and the heatmap when `isCustomVod` is set, so new library features there need the same check.

## D-002: The DGG live feed and live chat go through the server
Date: 2026-12-13 | Status: Accepted
Decision: The server connects to the DGG live and chat WebSockets. Browsers use `/api/dgg/live` and `/api/dgg/chat/stream`.
Why: Both DGG WebSockets return `403` to browsers (`AGENTS.md`, `264f7b1`).
Rejected: Connecting from the browser, because of the `403`.
Consequences: Live chat uses long-lived server-sent event streams, so the server and any proxy in front of it must not buffer or time them out.

## D-003: TV playback defaults to Kick
Date: 2026-12-14 | Status: Accepted
Decision: The TV library opens the Kick recording when a VOD has one. YouTube stays available from the VOD's menu (`9b75ec1`).
Why: Native video with hls.js uses far less memory and CPU than a cross-origin YouTube iframe on TV boxes with 3 GB of RAM (comment in `TvHomePage.tsx`).
Rejected: YouTube as the TV default, for the same reason.
Consequences: Problems with Kick playback or matching affect TV viewers first. New ways to open a VOD on TV should keep this default.

## D-004: Split Kick recordings play as one video
Date: 2026-12-16 | Status: Accepted
Decision: Kick recordings that together match one YouTube VOD are linked to it and streamed as one continuous playlist (`c3f8d7b`).
Why: A brief disconnect can split a broadcast into several Kick recordings while YouTube keeps one continuous VOD (`docs/vod-matching.md`, "Split Kick recordings matched to one YouTube VOD").
Rejected: None recorded.
Consequences: A VOD can have up to six Kick parts. Chat, heatmap and seeking must account for the gaps between them. Update `docs/vod-matching.md` when the linking rules change.

## D-005: The app archives DGG chat and polls itself
Date: 2026-12-16 | Status: Accepted
Decision: The server stays connected to DGG chat and stores messages and polls as they arrive (`e084af9`, `3da6bb9`). Polecat fills hours that were not fully captured.
Why: It is simple and avoids relying on third-party services. The added load is very low because the server already had a live WebSocket watcher for TV live chat (owner, 2026-12-30).
Rejected: Relying on third-party services for chat and polls, for the same reason.
Consequences: Restarts and lost connections leave gaps that must be refilled from Polecat without losing newer messages that only the live archive has (`82377be`). Archived chat and polls use database space until `CHAT_RETENTION_DAYS` removes them.

## D-006: One slow worker builds heatmaps, mostly on demand
Date: 2026-12-17 | Status: Accepted
Decision: A single paced worker builds hourly summaries that all viewers share. By default it builds older hours when someone opens the VOD, and builds live streams, new chat imports and recent recordings without waiting for a viewer (`5e3d9f0`, `c933535`, `docs/chat-activity.md`).
Why: The app shares a small server with PostgreSQL, where sustained swapping can stall playback. Heavy background work should start with one worker and reuse results across viewers (`AGENTS.md`, "Production server limits"). The pacing targets about 5% active time while reading chat (`docs/chat-activity.md`).
Rejected: Building every eligible hour by default. It remains available as `CHAT_ACTIVITY_GENERATE=true`, but can start a backlog (`docs/chat-activity.md`).
Consequences: Older heatmaps fill in after the VOD is opened. Measure memory, swap, disk and playback before adding workers or shortening the pauses.

## D-007: No YouTube transcripts
Date: 2026-12-18 | Status: Accepted
Decision: Searchable YouTube transcripts were added in `4c0e07c` and removed the same day in `ea2098f`. The follow controls for chapters stayed.
Why: They didn't work, because YouTube refused the requests (owner, 2026-12-30).
Rejected: Keeping the transcript lookup and panel, for the same reason.
Consequences: Before adding transcripts again, show that YouTube accepts the requests. The removed code is in `4c0e07c`.

## D-008: A clip is only a link
Date: 2026-12-31 | Status: Accepted
Decision: A clip link holds the VOD, start, end, player and optional title and chat timing (`web/src/lib/clip.ts`). The server stores nothing and no video is generated.
Why: The owner wanted no generated files and chose this over saved short links (owner, 2026-12-31). It needs no sign-in, storage or moderation.
Rejected: Short links saved on the server. They would allow a list of clips, view counts and deletion, but need storage and abuse limits. Kick ids in links to VODs that are also on YouTube: the server forgets them when Kick deletes the recording, so the clip couldn't switch to YouTube. The path is `/clip/{player}/{YouTube id}` instead, with a Kick id only for VODs that are not on YouTube.
Consequences: Links are longer, can't be listed or taken back, and anyone can edit the title in one. Links already shared must keep working when the format changes. A corrected chat timing is copied into the link and doesn't follow later corrections.

## D-009: "The eye" look replaces Tailwind's colours through CSS variables
Date: 2026-12-31 | Status: Accepted (Android TV part replaced by D-019)
Decision: `web/src/theme.css` gives Tailwind's zinc and sky colours new values, and adds names such as `page`, `raised` and `go`. Android TV mode (`html.tv-mode`) keeps the old values. The Gabarito font is served from `web/public/fonts` (SIL Open Font License).
Why: The owner found the old look busy and soulless and picked this direction from mockups (owner, 2026-12-31). Variables restyle every part without rewriting its classes, and TV shares the chat and player components.
Rejected: Loading the font from Google Fonts, which would send every visitor's address to Google.
Consequences: `zinc` classes are blue outside TV mode. Use the named colours instead of hex values, and check shared components in TV mode too.

## D-010: Split thumbnails blink, and the player has one floating panel
Date: 2026-12-31 | Status: Partly replaced by D-011 (bars, panel and highlight colour)
Decision: A VOD with both recordings shows one card, split along a curved line. Pointing at a side shuts the card along that line and opens it on that recording. The curves are CSS clip paths driven by registered custom properties (`split-thumbnail.css`). Both players share `PlayerPanel`, a see-through panel over the video that sits below it on an upright phone. Chat activity is drawn as thin bars (`bars` in `activity.ts`). The highlight colour is purple, set once by `--highlight` in `theme.css`.
Why: The owner picked these from mockups (owner, 2026-12-31). Red and green no longer mark the two players, so the choice needed another sign.
Rejected: Buttons to switch the picture, and more eyes on the card, which the owner found too much.
Consequences: Touch screens have no blink, only the split. Old browsers without `@property` swap the pictures without the animation. The clip editor still draws chat activity as a filled wave.

## D-011: The player page has an eyelid for chapters and one settings menu
Date: 2026-12-31 | Status: Partly replaced by D-012 (one settings menu, one set of colours)
Decision: The current chapter is an eyelid above chat (`ChapterLid`). Opening it slides the lid over chat with all chapters. The bar below the video is gone. The timeline lies on top of the buttons, which are one pill or a thin row, kept per browser (`playerLayout.ts`). Speed, quality, subtitles, heatmap and audio-only share one menu (`PlayerSettings`), and seldom used links sit in a menu in the top bar (`WatchMenu`). Chat activity is a filled wave again, small on an upright phone until the viewer seeks. The colours are blue-violet, with the page background in `--fade`.
Why: The owner picked these from mockups (owner, 2026-12-31). The panel covered too much of the video, the bars were hard to read, and the purple looked like Twitch.
Rejected: Controls below the video on a large screen, vertical controls, and a mirrored heatmap.
Consequences: `chapterBarPos` stays in the API and saved preferences, but the website ignores it. Android TV keeps its own chapter bar and controls.

## D-012: People can pick one of eight colour themes, and common settings are on the player bar
Date: 2026-12-31 | Status: Accepted
Decision: Every colour that belongs to a theme is a variable in `web/src/palettes.css`, chosen by `data-palette` on `<html>`. There are eight themes, two of them near black, each for light and dark. The choice is kept per browser in `omnivods:palette`, like light or dark, and the script in `index.html` applies it before the first paint. Speed, subtitles, heatmap and Kick's audio-only have their own buttons on the player bar. Where the player is narrower than about 600 pixels, or below the video on an upright phone, they are in the settings menu instead. Until the viewer drags it, chat takes the width that is left beside a 16:9 picture as tall as chat, between 300 and 560 pixels.
Why: The owner asked for a colour picker and for the common settings to be one click away (owner, 2026-12-31).
Rejected: Free colour choice, because text could become unreadable. Saving the theme to the account, because light or dark isn't saved there either.
Consequences: A new theme needs two blocks in `palettes.css`, a line in `lib/palettes.ts` and one in `index.html`. Black and Midnight also replace the blue greys. `tests/palettes.test.mjs` checks that they agree. Android TV has no themes.

## D-013: Both players share one pause eye, loading screen and phone behaviour
Date: 2026-12-31 | Status: Accepted (changes the phone heatmap in D-011)
Decision: `PlayerScreens.tsx` holds the loading screen and the audio-only screen, on the page background with the blurred thumbnail. YouTube and Kick both show the play eye over a paused video. On YouTube the loading screen ends when something plays, or at the latest 2.5 seconds after the embed is ready. On an upright phone the heatmap is 8 pixels high, 38 while the large buttons are visible and 62 while seeking. Starting a video by touch hides the large buttons at once. The colour picker has its own button in the watch page's top bar.
Why: The owner wanted the players to look and behave the same (owner, 2026-12-31).
Consequences: The time limit is there because the embed doesn't say when autoplay is blocked. Below 480 pixels the button for the other player is in the top bar's menu. Android TV keeps YouTube's own loading and has no pause eye, but its Kick player shows the new loading screen.

## D-014: The player bar shows changed settings where there isn't room for all
Date: 2026-12-31 | Status: Accepted (changes which settings D-012 puts on the bar)
Decision: Speed, subtitles, quality and audio-only have a button on a wide bar. The heatmap settings are in the settings menu. On a narrow bar or an upright phone all of them are in the menu, and one that is changed also gets a button, speed first. `PlayerSettings` measures what fits. If the first one doesn't, the total time gives up its place.
Why: The owner changes speed often on a phone and seldom changes the heatmap (owner, 2026-12-31).
Rejected: Fixed widths per screen size, because the time and the live buttons vary in length.

## D-015: Polls keep the layout of DGG chat but take the theme's colours
Date: 2026-12-31 | Status: Accepted (Android TV part replaced by D-019)
Decision: Order, texts and bars stay as in DGG chat. Panel, boxes and time bar follow the colour theme. Red while voting and green for the winner are the same two pastels in every theme. Android TV keeps the DGG colours.
Why: The grey and bright blue boxes were left over from the old design, but viewers know the layout (owner, 2026-12-31).

## D-016: Chat links look like on destiny.gg
Date: 2026-12-31 | Status: Accepted (Android TV part replaced by D-019)
Decision: Links in chat are plain coloured text. NSFW, NSFL and spoiler links only get round dots below them, in about the colour of DGG's dashed line for that tag, without badges. Light themes use darker versions of these colours and of name colours that are too light. Android TV keeps the badges.
Why: The badges and boxes were too busy, and viewers know the lines from DGG chat. The owner tried DGG's dashed line, thin and thick, and picked round dots from mockups (2026-12-31).

## D-017: The chat-only page has a line for the current day
Date: 2026-12-31 | Status: Accepted
Decision: Chat without a video has no length, so its seek line covers the day of the playhead on the viewer's clock, up to now. Another day is picked in the date and time window.
The controls stand above chat. They jump by 10 seconds and 1 minute, and the position of chat has buttons of its own.
Why: The page got the buttons of the player, and a line needs a start and an end. A day matches how people look up a moment. The owner wants the controls on top (2026-12-31).

## D-018: The card over the seek bar shows picture, chapter, category and time
Date: 2026-12-31 | Status: Accepted
Decision: The card is dark glass like the pill bar in every theme. It no longer shows the number of messages, the top emotes or a second time. An emote filter and a heatmap marker each add a short line. Screen readers still hear the counts. The chapter under the pointer only stands out on the line itself.
Why: The old card held too much and looked clunky, and the lit box around the chapter looked odd (owner, picked from mockups, 2026-12-31).

## D-019: Android TV has the design of the website, without blur or themes
Date: 2026-12-31 | Status: Accepted (floating chat changed by D-021; changes what D-009, D-015 and D-016 say about Android TV)
Decision: `html.tv-mode` in `web/src/tv.css` sets the colours of the dark Blue-violet theme and the Gabarito font. Panels are solid. The library has the website's split cards, but they don't blink. Polls look like on the website. Tagged links have the website's colours and keep a written label. The first press of an arrow key moves the video at once, more presses add up and move it 300 ms after the last one, and holding the key gets faster (`useTvSeek.ts`). The control bar opens on play and pause unless another button was used in the last 10 seconds.
Why: The owner wants the same design on TV and found the controls sluggish and unintuitive (owner, 2026-12-31). Blur over video is slow in Android TV WebViews (`AGENTS.md`). Dots under links are too small to see from a couch, and a remote has no tooltip.
Rejected: The colour themes on TV, because nobody asked for a picker there.
Consequences: The TV colours repeat those of `palettes.css` and `theme.css`, so a change to the default theme needs both. The split cards load a second picture per VOD.

## D-020: The look belongs to the account
Date: 2026-12-31 | Status: Accepted
Decision: Dark or light, the colour theme and the style of the player's controls are saved in this browser and, for signed-in users, in the account's preferences (`useAccountLook.ts`). The account wins when it arrives, except over a change made meanwhile or one an earlier visit could not save. An account without a choice gets the one of this browser if it differs from the default. The page still starts with the look of the browser, so nothing waits for the account.
Why: The owner expected the look to follow the account (2026-12-31).
Rejected: Keeping these values with the other guest settings, because `index.html` needs the theme before the app loads, and a look alone must not stop those settings from moving to a new account.
Consequences: A new theme needs its id in `preferenceChoices` (`router.go`), which a Go test checks. Android TV neither reads nor writes these values.

## D-021: The floating chat on Android TV is see-through black, polls included
Date: 2026-12-31 | Status: Accepted (changes polls and solid panels in D-019)
Decision: Chat over the video has a black background at 25% by default, and the viewer can change how dark it is. Nothing inside it adds a background. A poll there has no panel or boxes, only solid bars on dark tracks. Beside the video, chat and polls keep the colours of the design.
Why: The owner wants to see the video through chat and polls, and found the blue tint wrong there (owner, 2026-12-31).
Consequences: At 25% light names are hard to read over a very bright picture. A new surface inside chat must be cleared under `.tv-chat-overlay` in `web/src/tv.css`.

## D-022: The eyes can be kept still
Date: 2027-01-01 | Status: Accepted
Decision: "Moving eyes" in the colour menu stops every eye from blinking, dozing and looking around, along with the blink of cards and clips (`movingEyes.ts`, `still-eyes.css`). They still show a state, such as watched or open. The choice is saved like the rest of the look (D-020). The switch is hidden on a device that asks for less motion, because the eyes are still there anyway.
Why: A viewer found the eyes distracting (issue #16), and only the device's own setting stopped them, along with every other animation. The owner wants the switch in the colour menu (owner, 2027-01-01).
Consequences: A new eye animation must check `eyesStandStill` or get a line in `still-eyes.css`. A new value needs `preferenceChoices` in `router.go` too.

## D-023: The YouTube quality is picked in YouTube's own menu
Date: 2027-01-01 | Status: Accepted
Decision: **Video quality** in the YouTube player's settings reloads the embed with YouTube's controls in place of ours. **Back to OmniVODs player** in a bar below the picture reloads it again with ours. Position, sound, speed and our subtitle choice carry over (`YouTubeQuality.tsx`, `switchControls` in `YouTubePlayer.tsx`). On the watch page, viewers can also keep YouTube's player with **Use YouTube's player**, remembered per browser (`youTubeControls.ts`). Its way back is in the top bar, so the video keeps its size and nothing covers YouTube's player. Clips have no such bar, so there YouTube's controls only show while a quality is picked. TV mode always uses ours.
Why: YouTube ignores `setPlaybackQuality` and a page can't reach into the frame. A quality picked in YouTube's menu stayed with the controls hidden, on another video and after a browser restart (measured in Chromium with two public videos, 2027-01-01). The owner picked this from mockups.
YouTube's controls all the time are an option, not the default, because they cost the heatmap, chapter marks and seek previews (owner, 2027-01-01).
Rejected: Resizing the hidden frame, because it only nudges the automatic quality.
Consequences: Each change interrupts playback twice. It depends on YouTube keeping the choice in the frame's storage. YouTube doesn't report whether its CC button is on, so subtitles turned on there don't carry back to our player.

## D-024: A bookmark shows that the chapter bar opens
Date: 2027-01-01 | Status: Accepted (changes the chapter eye in D-011)
Decision: A ribbon hangs from the top of the chapter bar with the number of chapters, and a clock while LWOD is incomplete (`ChapterRibbon.tsx`). It fades from the colour of the bar into a muted highlight colour. It rolls up when the list opens, and an arrow takes its place. The bar and the list are smaller than before, and the time left hides where it doesn't fit beside the category.
Why: A viewer didn't see that the bar opens and found the list too big (issue #16). The owner tried several marks and colours on the running site and picked these (owner, 2027-01-01).
Rejected: The word "Chapters", which says no more about opening. A tab in the middle or a mark below the bar, because they cover chat. The eye, whose place the ribbon takes.

## D-025: The thin row is the default style of the player's controls
Date: 2027-01-01 | Status: Accepted, changes the default from D-011
Decision: The desktop player bar starts as a thin row instead of one pill (`playerLayout.ts`). Viewers who chose a style keep it, in the browser or the account.
Why: The owner asked for it (owner, 2027-01-01).

## D-026: The chapter bookmark has a list icon above the number
Date: 2027-01-01 | Status: Accepted (adds to the bookmark in D-024)
Decision: The ribbon on the chapter bar shows a list icon above the number of chapters (`ChapterRibbon.tsx`). The rest of D-024 stays.
Why: The owner tried the vertical word "Chapters" in place of the number, wanted the number to stay, and picked the icon (owner, 2027-01-01).
Rejected: The vertical word "Chapters" on the ribbon.

## D-027: Chat starts at the sizes of destiny.gg, with separate sizes for text and emotes
Date: 2027-01-01 | Status: Accepted
Decision: **Font size** and **Emote size** in the chat settings each go from 50% to 300%. 100% looks as large as destiny.gg's default. DGG has Roboto at 13px in a side panel and 14px to 16px in a wide chat. Gabarito's letters are 8% lower at the same size, so ours are 1px more. Emotes have their own size from DGG. Badges and timestamps go with the text. The font size zooms the whole list of messages (`.chat-lines`), and emotes get a zoom relative to it (`chatSize.ts`). Away from the defaults, `chat-text.css` replaces DGG's offsets so that emotes stay level with the text and large ones get taller lines. Chat only has its own two sizes. All are saved with the other chat settings. Android TV keeps its own text sizes.
Why: The owner asked for a font size whose default matches destiny.gg, then for a separate emote size and for sizes of its own in Chat only (owner, 2027-01-01). DGG's emote stylesheet has fixed pixel sizes for each emote, which only `zoom` scales together.
Rejected: Sizes in pixels, because DGG's default depends on the width of its chat. The same pixel size as DGG, because Gabarito looks smaller than Roboto.

## D-028: A pin takes the current chapter off the chat
Date: 2027-01-02 | Status: Accepted (adds to the chapter bar in D-024)
Decision: The current chapter is pinned above chat by default. The pin on the bar unpins it, which leaves only the bookmark over chat. The chapter list always shows the current chapter at the top, with the pin in the same spot, and the pin only changes the chat view. Each browser keeps its own choice (`chapterPin.ts`). On a phone held sideways the chapter name gets one line, and the button that moves chat to the other side is in the chat settings instead.
Why: A viewer found the bar too big on a phone held sideways (issue #16). The owner tried several versions on the running site and picked the pin as the familiar way to do this (owner, 2027-01-02).
Rejected: A bar of one line, which has no room for a useful name. An arrow that hides the bar. A pin over chat while the chapter is unpinned, because it covers messages, and inside the bookmark it is hard to hit.

## D-029: One small stylesheet makes every corner square
Date: 2027-01-02 | Status: Accepted
Decision: "I hate rounded corners" in the colour menu sets `data-corners` on `<html>`, and `square-corners.css` then overrides the radius of everything except a few circles. It is off by default and saved like the rest of the look (D-020). Android TV ignores it.
Why: The owner wanted the option as a joke that costs next to nothing (owner, 2027-01-02). The radius is set in over 200 places, many with sizes of their own.
Consequences: Nothing else adapts to the option. New features ignore it, and what doesn't look right with it stays that way.

## D-030: The server writes page details for search engines
Date: 2027-01-02 | Status: Accepted
Decision: For each page the server fills in the title, description, picture, main address, video data and a hidden chapter list in `index.html` (`internal/api/pagehead.go`). Crawlers may read `/api/vods`, and the rest of `/api/` stays closed to them.
Why: Link previews and many crawlers don't run the website's code, and the chapters only enter the page once a viewer opens the list. The owner asked for better search results (owner, 2027-01-02).
Rejected: Rendering the whole website on the server. It would need Node beside the Go server on a host with 1 GB of RAM.
Consequences: Opening a VOD page reads the VOD once more from the database. A new route in `App.tsx` also needs an entry in `headFor`, or the server answers 404. The hidden list must only hold what the chapter list shows, because search engines penalise hidden text that viewers can't reach.
