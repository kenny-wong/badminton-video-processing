-- A league entry (lib/shires.js): 'shires' for a Shires League team match, NULL for a tournament.
ALTER TABLE tournaments ADD COLUMN league TEXT;
