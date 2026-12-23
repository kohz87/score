-- Whether a model takes pictures (RT.R6-8): `browser_look` is offered only to one that does.
-- NULL: not known, which counts as no. For a person's row it is their own word.
ALTER TABLE model_prices ADD COLUMN pictures INTEGER CHECK (pictures IN (0, 1));
