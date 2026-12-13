
const express = require("express");
const router = express.Router();

const db = require("../database");
const authMiddleware = require("../middleware/authMiddleware");

// =====================================
// TOGGLE LIKE / REACTION ON A POST
// POST /api/interactions/like
// =====================================

router.post("/like", authMiddleware, (req, res) => {
    const { postId, reaction = "like" } = req.body || {};
    const userId = req.user.id;

    if (!postId) {
        return res.status(400).json({
            success: false,
            message: "Post ID is required."
        });
    }

    const validReactions = ["like", "love", "haha", "wow", "sad", "angry"];
    const cleanReaction = validReactions.includes(reaction) ? reaction : "like";

    db.get(
        "SELECT id, reaction FROM post_likes WHERE post_id = ? AND user_id = ?",
        [postId, userId],
        (err, existing) => {
            if (err) {
                console.error("Like check error:", err.message);
                return res.status(500).json({
                    success: false,
                    message: "Could not process reaction."
                });
            }

            if (existing) {
                if (existing.reaction === cleanReaction) {
                    db.run(
                        "DELETE FROM post_likes WHERE id = ?",
                        [existing.id],
                        err => {
                            if (err) {
                                return res.status(500).json({
                                    success: false,
                                    message: "Could not remove reaction."
                                });
                            }
                            return res.json({
                                success: true,
                                action: "removed",
                                reaction: null
                            });
                        }
                    );
                } else {
                    db.run(
                        "UPDATE post_likes SET reaction = ? WHERE id = ?",
                        [cleanReaction, existing.id],
                        err => {
                            if (err) {
                                return res.status(500).json({
                                    success: false,
                                    message: "Could not update reaction."
                                });
                            }
                            return res.json({
                                success: true,
                                action: "updated",
                                reaction: cleanReaction
                            });
                        }
                    );
                }
            } else {
                db.run(
                    "INSERT INTO post_likes (post_id, user_id, reaction) VALUES (?, ?, ?)",
                    [postId, userId, cleanReaction],
                    function (err) {
                        if (err) {
                            console.error("Create like error:", err.message);
                            return res.status(500).json({
                                success: false,
                                message: "Could not add reaction."
                            });
                        }
                        return res.status(201).json({
                            success: true,
                            action: "added",
                            reaction: cleanReaction
                        });
                    }
                );
            }
        }
    );
});

// =====================================
// GET LIKES / REACTION COUNTS FOR A POST
// GET /api/interactions/likes/:postId
// =====================================

router.get("/likes/:postId", authMiddleware, (req, res) => {
    const postId = req.params.postId;

    db.all(
        `SELECT reaction, COUNT(*) as count
         FROM post_likes
         WHERE post_id = ?
         GROUP BY reaction`,
        [postId],
        (err, rows) => {
            if (err) {
                console.error("Get likes error:", err.message);
                return res.status(500).json({
                    success: false,
                    message: "Could not load reactions."
                });
            }

            const counts = {};
            let total = 0;
            let userReaction = null;

            rows.forEach(row => {
                counts[row.reaction] = row.count;
                total += row.count;
            });

            db.get(
                "SELECT reaction FROM post_likes WHERE post_id = ? AND user_id = ?",
                [postId, req.user.id],
                (err, userLike) => {
                    if (err) {
                        console.error("Get user like error:", err.message);
                        return res.status(500).json({
                            success: false,
                            message: "Could not load user reaction."
                        });
                    }

                    userReaction = userLike ? userLike.reaction : null;

                    return res.json({
                        success: true,
                        total,
                        counts,
                        userReaction
                    });
                }
            );
        }
    );
});

// =====================================
// ADD A COMMENT TO A POST
// POST /api/interactions/comment
// =====================================

router.post("/comment", authMiddleware, (req, res) => {
    const { postId, comment } = req.body || {};
    const userId = req.user.id;

    if (!postId || !comment || !comment.trim()) {
        return res.status(400).json({
            success: false,
            message: "Post ID and comment text are required."
        });
    }

    const cleanComment = comment.trim().slice(0, 1000);

    db.run(
        "INSERT INTO post_comments (post_id, user_id, comment) VALUES (?, ?, ?)",
        [postId, userId, cleanComment],
        function (err) {
            if (err) {
                console.error("Create comment error:", err.message);
                return res.status(500).json({
                    success: false,
                    message: "Could not add comment."
                });
            }

            db.get(
                `SELECT post_comments.id, post_comments.comment, post_comments.created_at,
                        users.id as user_id, users.username, users.phone, users.email
                 FROM post_comments
                 INNER JOIN users ON post_comments.user_id = users.id
                 WHERE post_comments.id = ?`,
                [this.lastID],
                (err, row) => {
                    if (err) {
                        return res.status(201).json({
                            success: true,
                            message: "Comment added.",
                            comment: {
                                id: this.lastID,
                                post_id: postId,
                                user_id: userId,
                                comment: cleanComment,
                                created_at: new Date().toISOString()
                            }
                        });
                    }

                    return res.status(201).json({
                        success: true,
                        message: "Comment added.",
                        comment: {
                            id: row.id,
                            post_id: postId,
                            user_id: row.user_id,
                            username: row.username,
                            comment: row.comment,
                            created_at: row.created_at
                        }
                    });
                }
            );
        }
    );
});

// =====================================
// GET COMMENTS FOR A POST
// GET /api/interactions/comments/:postId
// =====================================

router.get("/comments/:postId", authMiddleware, (req, res) => {
    const postId = req.params.postId;

    db.all(
        `SELECT post_comments.id, post_comments.comment, post_comments.created_at,
                users.id as user_id, users.username, users.phone, users.email
         FROM post_comments
         INNER JOIN users ON post_comments.user_id = users.id
         WHERE post_comments.post_id = ?
         ORDER BY post_comments.created_at ASC`,
        [postId],
        (err, rows) => {
            if (err) {
                console.error("Get comments error:", err.message);
                return res.status(500).json({
                    success: false,
                    message: "Could not load comments."
                });
            }

            return res.json({
                success: true,
                comments: rows || []
            });
        }
    );
});

module.exports = router;
