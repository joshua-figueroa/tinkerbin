-- name: InsertIdeaGeneration :exec
INSERT INTO idea_generations (ideas, inventory_limited) VALUES ($1, $2);

-- name: ListIdeaGenerations :many
SELECT * FROM idea_generations
ORDER BY created_at DESC, id DESC
LIMIT 21;

-- name: ListOlderIdeaGenerations :many
SELECT g.* FROM idea_generations g
WHERE (g.created_at, g.id) < (
    SELECT anchor.created_at, anchor.id FROM idea_generations anchor WHERE anchor.id = $1
)
ORDER BY g.created_at DESC, g.id DESC
LIMIT 21;
