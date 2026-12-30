-- What each rendered video was made with (JSON), shown beside it in the editor.
ALTER TABLE matches ADD COLUMN render_options TEXT;
ALTER TABLE matches ADD COLUMN highlights_options TEXT;
