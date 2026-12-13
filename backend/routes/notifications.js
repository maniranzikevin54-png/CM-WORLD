const express = require("express");
const authMiddleware = require("../middleware/authMiddleware");
const db = require("../database");

const router = express.Router();

router.get("/", authMiddleware, (req, res) => {
    db.all(
        `SELECT id, type, title, body, link, is_read, created_at
         FROM notifications
         WHERE user_id = ?
         ORDER BY created_at DESC
         LIMIT 100`,
        [req.user.id],
        (err, notifications) => {
            if (err) {
                return res.status(500).json({
                    success: false,
                    message: "Could not load notifications."
                });
            }
            res.json({ success: true, notifications });
        }
    );
});

router.patch("/:id/read", authMiddleware, (req, res) => {
    db.run(
        `UPDATE notifications
         SET is_read = 1
         WHERE id = ? AND user_id = ?`,
        [Number(req.params.id), req.user.id],
        function (err) {
            if (err) {
                return res.status(500).json({
                    success: false,
                    message: "Could not update notification."
                });
            }
            res.json({ success: true, updated: this.changes });
        }
    );
});

router.post("/push/subscribe", authMiddleware, (req, res) => {
    const subscription = req.body.subscription;

    if (!subscription?.endpoint) {
        return res.status(400).json({
            success: false,
            message: "Invalid push subscription."
        });
    }

    db.run(
        `INSERT INTO push_subscriptions
         (user_id, endpoint, p256dh, auth)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id, endpoint)
         DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth`,
        [
            req.user.id,
            subscription.endpoint,
            subscription.keys?.p256dh || null,
            subscription.keys?.auth || null
        ],
        err => {
            if (err) {
                return res.status(500).json({
                    success: false,
                    message: "Could not save push subscription."
                });
            }
            res.json({
                success: true,
                message: "Push notifications enabled."
            });
        }
    );
});

module.exports = router;
