const express = require("express");
const authMiddleware = require("../middleware/authMiddleware");
const db = require("../database");

const router = express.Router();

router.get("/marketplace", authMiddleware, (req, res) => {
    db.all(
        `SELECT marketplace_items.*, users.username
         FROM marketplace_items
         INNER JOIN users ON users.id = marketplace_items.user_id
         ORDER BY created_at DESC
         LIMIT 100`,
        [],
        (err, items) => {
            if (err) {
                return res.status(500).json({
                    success: false,
                    message: "Could not load marketplace."
                });
            }
            res.json({ success: true, items });
        }
    );
});

router.post("/marketplace", authMiddleware, (req, res) => {
    const title = String(req.body.title || "").trim();
    const price = Number(req.body.price);
    const description = String(req.body.description || "").trim();

    if (!title || !Number.isFinite(price) || price < 0) {
        return res.status(400).json({
            success: false,
            message: "Enter a valid title and price."
        });
    }

    db.run(
        `INSERT INTO marketplace_items
         (user_id, title, price, description, media_url)
         VALUES (?, ?, ?, ?, ?)`,
        [
            req.user.id,
            title,
            price,
            description,
            req.body.mediaUrl || null
        ],
        function (err) {
            if (err) {
                return res.status(500).json({
                    success: false,
                    message: "Could not publish listing."
                });
            }
            res.status(201).json({
                success: true,
                itemId: this.lastID
            });
        }
    );
});

router.get("/campaigns", authMiddleware, (req, res) => {
    db.all(
        `SELECT *
         FROM campaigns
         WHERE user_id = ?
         ORDER BY created_at DESC`,
        [req.user.id],
        (err, campaigns) => {
            if (err) {
                return res.status(500).json({
                    success: false,
                    message: "Could not load campaigns."
                });
            }
            res.json({ success: true, campaigns });
        }
    );
});

router.post("/campaigns", authMiddleware, (req, res) => {
    const name = String(req.body.name || "").trim();
    const goal = String(req.body.goal || "").trim();
    const budget = Number(req.body.budget);

    if (!name || !goal || !Number.isFinite(budget) || budget <= 0) {
        return res.status(400).json({
            success: false,
            message: "Enter a valid campaign name, goal and budget."
        });
    }

    db.run(
        `INSERT INTO campaigns
         (user_id, name, goal, budget)
         VALUES (?, ?, ?, ?)`,
        [req.user.id, name, goal, budget],
        function (err) {
            if (err) {
                return res.status(500).json({
                    success: false,
                    message: "Could not create campaign."
                });
            }
            res.status(201).json({
                success: true,
                campaignId: this.lastID
            });
        }
    );
});

module.exports = router;
