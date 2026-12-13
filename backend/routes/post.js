
const express = require("express");
const router = express.Router();

const db = require("../database");
const authMiddleware = require("../middleware/authMiddleware");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const storage = require("../storage");

const mediaFolder = path.join(__dirname, "..", "uploads");

if (!fs.existsSync(mediaFolder)) {
    fs.mkdirSync(mediaFolder, { recursive: true });
}

const mediaUpload = multer({
    dest: mediaFolder,
    limits: { fileSize: 3 * 1024 * 1024 * 1024 },
    fileFilter: (req, file, callback) => {
        if (
            file.mimetype.startsWith("image/") ||
            file.mimetype.startsWith("video/")
        ) {
            callback(null, true);
        } else {
            callback(new Error("Only image and video files are allowed."));
        }
    }
});

router.post(
    "/media/upload",
    authMiddleware,
    mediaUpload.single("media"),
    async (req, res) => {
        if (!req.file) {
            return res.status(400).json({
                success: false,
                message: "Select an image or video file."
            });
        }

        try {
            const quota = await storage.canStore(
                req.user.id,
                req.file.size
            );

            if (!quota.allowed) {
                fs.unlink(req.file.path, () => {});
                return res.status(413).json({
                    success: false,
                    message: "Storage limit reached. Your account limit is 3 GB."
                });
            }
        } catch (error) {
            fs.unlink(req.file.path, () => {});
            return res.status(500).json({
                success: false,
                message: "Could not verify storage."
            });
        }

        const extension = path.extname(req.file.originalname).toLowerCase();
        const safeName = req.file.filename + extension;

        fs.rename(
            req.file.path,
            path.join(mediaFolder, safeName),
            async err => {
                if (err) {
                    return res.status(500).json({
                        success: false,
                        message: "Could not store media."
                    });
                }

                const mediaUrl = "/uploads/" + safeName;

                try {
                    await storage.addUsage(
                        req.user.id,
                        req.file.size,
                        mediaUrl
                    );
                } catch {
                    fs.unlink(path.join(mediaFolder, safeName), () => {});
                    return res.status(500).json({
                        success: false,
                        message: "Could not update storage usage."
                    });
                }

                res.status(201).json({
                    success: true,
                    message: "Media uploaded successfully.",
                    mediaType: req.file.mimetype.startsWith("video/")
                        ? "video"
                        : "image",
                    mediaUrl
                });
            }
        );
    }
);

// =====================================
// CREATE A NEW POST
// POST /api/posts
// =====================================

router.post("/", authMiddleware, (req, res) => {

    const { content, mediaType, mediaUrl } = req.body;
    const userId = req.user.id;

    const hasContent = typeof content === "string" && content.trim();
    const hasMedia =
        typeof mediaUrl === "string" && mediaUrl.trim();

    if (!hasContent && !hasMedia) {
        return res.status(400).json({
            success: false,
            message: "Write something or add a photo/video."
        });
    }

    const cleanContent =
        typeof content === "string" ? content.trim().slice(0, 5000) : "";

    if (typeof content === "string" && content.trim().length > 5000) {
        return res.status(400).json({
            success: false,
            message: "Post is too long. Maximum is 5000 characters."
        });
    }

    const sql = `
        INSERT INTO posts (user_id, content, media_type, media_url)
        VALUES (?, ?, ?, ?)
    `;

    db.run(
        sql,
        [
            userId,
            cleanContent,
            mediaType || null,
            mediaUrl || null
        ],
        function (err) {

        if (err) {
            console.error("Create post error:", err.message);

            return res.status(500).json({
                success: false,
                message: "Could not publish post."
            });
        }

        res.status(201).json({
            success: true,
            message: "Post published successfully!",
            post: {
                id: this.lastID,
                user_id: userId,
                content: cleanContent,
                media_type: mediaType || null,
                media_url: mediaUrl || null
            }
        });
        }
    );
});


// =====================================
// GET ALL POSTS
// GET /api/posts
// =====================================

router.get("/", authMiddleware, (req, res) => {

    const sql = `
        SELECT
            posts.id,
            posts.user_id,
            posts.content,
            posts.media_type,
            posts.media_url,
            posts.created_at,
            users.username
        FROM posts
        INNER JOIN users ON posts.user_id = users.id
        ORDER BY posts.created_at DESC
    `;

    db.all(sql, [], (err, rows) => {

        if (err) {
            console.error("Get posts error:", err.message);

            return res.status(500).json({
                success: false,
                message: "Could not load posts."
            });
        }

        res.json({
            success: true,
            posts: rows
        });

    });

});

module.exports = router;
