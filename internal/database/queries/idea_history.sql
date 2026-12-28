-- name: InsertIdeaGeneration :exec
INSERT INTO idea_generations (ideas, inventory_limited) VALUES ($1, $2);

-- name: ListIdeaGenerations :many
SELECT * FROM idea_generations
WHERE ideas <> '[]'::jsonb
ORDER BY created_at DESC, id DESC
LIMIT 21;

-- name: ListOlderIdeaGenerations :many
SELECT g.* FROM idea_generations g
WHERE g.ideas <> '[]'::jsonb AND (g.created_at, g.id) < (
    SELECT anchor.created_at, anchor.id FROM idea_generations anchor WHERE anchor.id = $1
)
ORDER BY g.created_at DESC, g.id DESC
LIMIT 21;

-- name: DeleteIdea :exec
UPDATE idea_generations AS g
SET ideas = (
    SELECT COALESCE(jsonb_agg(item ORDER BY position), '[]'::jsonb)
    FROM jsonb_array_elements(g.ideas) WITH ORDINALITY AS entries(item, position)
    WHERE item->>'id' IS DISTINCT FROM sqlc.arg(idea_id)::uuid::text
)
WHERE g.id = sqlc.arg(generation_id)::uuid
  AND g.ideas @> jsonb_build_array(jsonb_build_object('id', sqlc.arg(idea_id)::uuid));
