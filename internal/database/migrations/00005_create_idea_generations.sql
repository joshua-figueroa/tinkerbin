-- +goose Up
CREATE TABLE idea_generations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT now(),
    ideas jsonb NOT NULL CHECK (
        CASE WHEN jsonb_typeof(ideas) = 'array'
            THEN jsonb_array_length(ideas) BETWEEN 1 AND 3
            ELSE false
        END
    ),
    inventory_limited boolean NOT NULL
);

CREATE INDEX idea_generations_created_at_id_idx ON idea_generations (created_at DESC, id DESC);

-- +goose Down
DROP TABLE idea_generations;
