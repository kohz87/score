-- Decision 254: too little memory for the app of a goal. Its next step waits; the text is for the person. NULL: it waits for none.
ALTER TABLE goal_work ADD COLUMN wait_memory TEXT;
