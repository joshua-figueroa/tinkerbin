-- +goose Up
ALTER TABLE idea_generations DROP CONSTRAINT idea_generations_ideas_check,
    ADD CONSTRAINT idea_generations_ideas_check CHECK (
        CASE WHEN jsonb_typeof(ideas) = 'array'
            THEN jsonb_array_length(ideas) BETWEEN 0 AND 3
            ELSE false END
    );

UPDATE idea_generations AS g
SET ideas = (
    SELECT jsonb_agg(item || jsonb_build_object('id', gen_random_uuid()) ORDER BY position)
    FROM jsonb_array_elements(g.ideas) WITH ORDINALITY AS entries(item, position)
);

-- +goose Down
DELETE FROM idea_generations WHERE ideas = '[]'::jsonb;
UPDATE idea_generations AS g
SET ideas = (
    SELECT jsonb_agg(item - 'id' ORDER BY position)
    FROM jsonb_array_elements(g.ideas) WITH ORDINALITY AS entries(item, position)
);
ALTER TABLE idea_generations DROP CONSTRAINT idea_generations_ideas_check,
    ADD CONSTRAINT idea_generations_ideas_check CHECK (
        CASE WHEN jsonb_typeof(ideas) = 'array'
            THEN jsonb_array_length(ideas) BETWEEN 1 AND 3
            ELSE false END
    );
