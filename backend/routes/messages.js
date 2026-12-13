const express = require("express");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const storage = require("../storage");

const db = require("../database");
const authMiddleware = require("../middleware/authMiddleware");

const router = express.Router();
const uploadsFolder = path.join(__dirname, "..", "uploads");

if (!fs.existsSync(uploadsFolder)) {
    fs.mkdirSync(uploadsFolder, { recursive: true });
}

const chunkFolder = path.join(__dirname, "..", "chunks");

if (!fs.existsSync(chunkFolder)) {
    fs.mkdirSync(chunkFolder, { recursive: true });
}

const videoUpload = multer({
    dest: uploadsFolder,
    limits: { fileSize: 3 * 1024 * 1024 * 1024 },
    fileFilter: (req, file, callback) => {
        if (file.mimetype.startsWith("video/")) {
            callback(null, true);
        } else {
            callback(new Error("Only video files are allowed."));
        }
    }
});

const messageAttachmentUpload = multer({
    dest: uploadsFolder,
    limits: { fileSize: 3 * 1024 * 1024 * 1024 },
    fileFilter: (req, file, callback) => {
        const blockedTypes = [
            "application/x-msdownload",
            "application/x-msdos-program"
        ];

        if (blockedTypes.includes(file.mimetype)) {
            callback(new Error("Executable attachments are not allowed."));
        } else {
            callback(null, true);
        }
    }
});

router.get("/users", authMiddleware, (req, res) => {
    const currentUserId = req.user.id;
    const query = String(req.query.q || "").trim();

    let sql = `
        SELECT id, username, email, phone
        FROM users
        WHERE id != ?
    `;
    const params = [currentUserId];

    if (query) {
        const search = `%${query.toLowerCase()}%`;
        sql += ` AND (
            lower(COALESCE(username, '')) LIKE ?
            OR lower(COALESCE(email, '')) LIKE ?
            OR replace(replace(replace(COALESCE(phone, ''), ' ', ''), '-', ''), '(', '') LIKE ?
        )`;
        params.push(search, search, search);
    }

    sql += " ORDER BY username ASC LIMIT 100";

    db.all(sql, params, (err, users) => {
        if (err) {
            return res.status(500).json({
                success: false,
                message: "Could not load users."
            });
        }
        res.json({ success: true, users });
    });
});

router.get("/people/search", authMiddleware, (req, res) => {
    const currentUserId = req.user.id;
    const query = String(req.query.q || "").trim();

    if (!query) {
        return res.json({ success: true, users: [] });
    }

    const search = `%${query.toLowerCase()}%`;
    const phoneSearch = `%${query.replace(/[\s()-]/g, "")}%`;

    db.all(
        `SELECT u.id, u.username, u.email, u.phone,
                fr.status AS request_status,
                fr.requester_id,
                fr.receiver_id
         FROM users u
         LEFT JOIN friend_requests fr
           ON (fr.requester_id = u.id AND fr.receiver_id = ?)
           OR (fr.requester_id = ? AND fr.receiver_id = u.id)
         WHERE u.id != ?
           AND (
                lower(COALESCE(u.username, '')) LIKE ?
                OR lower(COALESCE(u.email, '')) LIKE ?
                OR replace(replace(replace(COALESCE(u.phone, ''), ' ', ''), '-', ''), '(', '') LIKE ?
           )
         GROUP BY u.id
         ORDER BY u.username ASC
         LIMIT 50`,
        [currentUserId, currentUserId, currentUserId, search, search, phoneSearch],
        (err, users) => {
            if (err) {
                return res.status(500).json({
                    success: false,
                    message: "Could not search users."
                });
            }
            res.json({ success: true, users });
        }
    );
});

router.post("/friends/request", authMiddleware, (req, res) => {
    const requesterId = req.user.id;
    const receiverId = Number(req.body.receiverId);

    if (!Number.isInteger(receiverId) || receiverId <= 0 ||
        receiverId === requesterId) {
        return res.status(400).json({
            success: false,
            message: "Choose a valid user."
        });
    }

    db.get(
        "SELECT id FROM users WHERE id = ?",
        [receiverId],
        (err, receiver) => {
            if (err || !receiver) {
                return res.status(404).json({
                    success: false,
                    message: "User not found."
                });
            }

            db.run(
                `INSERT INTO friend_requests
                 (requester_id, receiver_id, status)
                 VALUES (?, ?, 'pending')
                 ON CONFLICT(requester_id, receiver_id)
                 DO UPDATE SET status = 'pending', created_at = CURRENT_TIMESTAMP`,
                [requesterId, receiverId],
                friendError => {
                    if (friendError) {
                        return res.status(500).json({
                            success: false,
                            message: "Could not send friend request."
                        });
                    }
                    res.status(201).json({
                        success: true,
                        message: "Friend request sent."
                    });
                }
            );
        }
    );
});

router.post("/friends/respond", authMiddleware, (req, res) => {
    const userId = req.user.id;
    const requesterId = Number(req.body.requesterId);
    const action = String(req.body.action || "").toLowerCase();

    if (!Number.isInteger(requesterId) ||
        !["accept", "reject"].includes(action)) {
        return res.status(400).json({
            success: false,
            message: "Invalid friend request."
        });
    }

    if (action === "reject") {
        db.run(
            `DELETE FROM friend_requests
             WHERE requester_id = ? AND receiver_id = ?`,
            [requesterId, userId],
            err => {
                if (err) {
                    return res.status(500).json({
                        success: false,
                        message: "Could not reject request."
                    });
                }
                res.json({ success: true, message: "Friend request rejected." });
            }
        );
        return;
    }

    db.run(
        `UPDATE friend_requests
         SET status = 'accepted'
         WHERE requester_id = ? AND receiver_id = ?`,
        [requesterId, userId],
        err => {
            if (err) {
                return res.status(500).json({
                    success: false,
                    message: "Could not accept request."
                });
            }
            res.json({ success: true, message: "Friend request accepted." });
        }
    );
});

router.get("/friends", authMiddleware, (req, res) => {
    const userId = req.user.id;

    db.all(
        `SELECT u.id, u.username, u.email, u.phone,
                fr.requester_id, fr.receiver_id, fr.status
         FROM friend_requests fr
         JOIN users u
           ON u.id = CASE
                WHEN fr.requester_id = ? THEN fr.receiver_id
                ELSE fr.requester_id
              END
         WHERE (fr.requester_id = ? OR fr.receiver_id = ?)
           AND fr.status = 'accepted'
         ORDER BY u.username ASC
         LIMIT 100`,
        [userId, userId, userId],
        (err, friends) => {
            if (err) {
                return res.status(500).json({
                    success: false,
                    message: "Could not load friends."
                });
            }

            db.all(
                `SELECT u.id, u.username, u.email, u.phone
                 FROM friend_requests fr
                 JOIN users u ON u.id = fr.requester_id
                 WHERE fr.receiver_id = ? AND fr.status = 'pending'
                 ORDER BY fr.created_at DESC
                 LIMIT 100`,
                [userId],
                (requestError, requests) => {
                    if (requestError) {
                        return res.status(500).json({
                            success: false,
                            message: "Could not load friend requests."
                        });
                    }
                    res.json({ success: true, friends, requests });
                }
            );
        }
    );
});

router.post(
    "/video/upload",
    authMiddleware,
    videoUpload.single("video"),
    async (req, res) => {
    if (!req.file) {
        return res.status(400).json({
            success: false,
            message: "Select a video file."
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
    } catch {
        fs.unlink(req.file.path, () => {});
        return res.status(500).json({
            success: false,
            message: "Could not verify storage."
        });
    }

    const extension = path.extname(req.file.originalname).toLowerCase();
    const safeName = req.file.filename + extension;
    const oldPath = req.file.path;
    const newPath = path.join(uploadsFolder, safeName);

    fs.rename(oldPath, newPath, async err => {
        if (err) {
            return res.status(500).json({
                success: false,
                message: "Could not store video."
            });
        }

        const videoUrl = "/uploads/" + safeName;

        try {
            await storage.addUsage(
                req.user.id,
                req.file.size,
                videoUrl
            );
        } catch {
            fs.unlink(newPath, () => {});
            return res.status(500).json({
                success: false,
                message: "Could not update storage usage."
            });
        }

        db.run(
            `INSERT INTO shorts (user_id, caption, video_url)
             VALUES (?, ?, ?)`,
            [
                req.user.id,
                String(req.body.caption || "").trim(),
                videoUrl
            ],
            function (shortError) {
                if (shortError) {
                    return res.status(500).json({
                        success: false,
                        message: "Video stored but could not be published."
                    });
                }

                res.status(201).json({
                    success: true,
                    message: "Video uploaded successfully.",
                    url: videoUrl,
                    short: {
                        id: this.lastID,
                        user_id: req.user.id,
                        caption: String(req.body.caption || "").trim(),
                        video_url: videoUrl
                    }
                });
            }
        );
    });
});

router.get("/storage", authMiddleware, async (req, res) => {
    try {
        const used = await storage.getUsage(req.user.id);
        res.json({
            success: true,
            used,
            limit: storage.STORAGE_LIMIT_BYTES
        });
    } catch {
        res.status(500).json({
            success: false,
            message: "Could not load storage usage."
        });
    }
});

router.get("/shorts", authMiddleware, (req, res) => {
    db.all(
        `SELECT shorts.id, shorts.user_id, shorts.caption,
                shorts.video_url, shorts.created_at,
                users.username
         FROM shorts
         INNER JOIN users ON users.id = shorts.user_id
         ORDER BY shorts.created_at DESC`,
        [],
        (err, shorts) => {
            if (err) {
                return res.status(500).json({
                    success: false,
                    message: "Could not load short videos."
                });
            }

            res.json({ success: true, shorts });
        }
    );
});

router.post(
    "/attachment",
    authMiddleware,
    messageAttachmentUpload.single("attachment"),
    async (req, res) => {
        if (!req.file) {
            return res.status(400).json({
                success: false,
                message: "Select an attachment."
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
        } catch {
            fs.unlink(req.file.path, () => {});
            return res.status(500).json({
                success: false,
                message: "Could not verify storage."
            });
        }

        const extension =
            path.extname(req.file.originalname).toLowerCase();
        const safeName = req.file.filename + extension;

        fs.rename(
            req.file.path,
            path.join(uploadsFolder, safeName),
            async err => {
                if (err) {
                    return res.status(500).json({
                        success: false,
                        message: "Could not store attachment."
                    });
                }

                const mime = req.file.mimetype;
                const attachmentType = mime.startsWith("image/")
                    ? "image"
                    : mime.startsWith("video/")
                        ? "video"
                        : mime.startsWith("audio/")
                            ? "audio"
                            : "file";

                const attachmentUrl =
                    "/uploads/" + safeName;

                try {
                    await storage.addUsage(
                        req.user.id,
                        req.file.size,
                        attachmentUrl
                    );
                } catch {
                    fs.unlink(path.join(uploadsFolder, safeName), () => {});
                    return res.status(500).json({
                        success: false,
                        message: "Could not update storage usage."
                    });
                }

                res.status(201).json({
                    success: true,
                    attachmentUrl,
                    attachmentType,
                    attachmentName: req.file.originalname
                });
            }
        );
    }
);

router.post("/send", authMiddleware, (req, res) => {
    const senderId = req.user.id;
    const {
        receiverId,
        message,
        attachmentUrl,
        attachmentType,
        attachmentName
    } = req.body;

    const cleanMessage =
        typeof message === "string" ? message.trim() : "";

    if (!receiverId || (!cleanMessage && !attachmentUrl)) {
        return res.status(400).json({
            success: false,
            message: "Receiver and message or attachment are required."
        });
    }
    if (Number(receiverId) === Number(senderId)) {
        return res.status(400).json({
            success: false,
            message: "You cannot send a message to yourself."
        });
    }

    if (cleanMessage.length > 5000) {
        return res.status(400).json({
            success: false,
            message: "Message is too long."
        });
    }

    db.get("SELECT id FROM users WHERE id = ?", [receiverId], (err, user) => {
        if (err) {
            return res.status(500).json({
                success: false,
                message: "Database error."
            });
        }
        if (!user) {
            return res.status(404).json({
                success: false,
                message: "Receiver not found."
            });
        }

        db.run(
            `INSERT INTO messages
             (sender_id, receiver_id, message,
              attachment_url, attachment_type, attachment_name)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [
                senderId,
                receiverId,
                cleanMessage,
                attachmentUrl || null,
                attachmentType || null,
                attachmentName || null
            ],
            function (sendError) {
                if (sendError) {
                    return res.status(500).json({
                        success: false,
                        message: "Message could not be sent."
                    });
                }
                res.status(201).json({
                    success: true,
                    message: "Message sent successfully.",
                    messageId: this.lastID
                });
            }
        );
    });
});

router.get("/conversation/:userId", authMiddleware, (req, res) => {
    const currentUserId = req.user.id;
    const otherUserId = Number(req.params.userId);

    if (!Number.isInteger(otherUserId) || otherUserId <= 0 ||
        otherUserId === Number(currentUserId)) {
        return res.status(400).json({
            success: false,
            message: "Invalid user ID."
        });
    }

    db.all(
        `SELECT id, sender_id, receiver_id, message,
                attachment_url, attachment_type, attachment_name,
                is_read, created_at
         FROM messages
         WHERE (sender_id = ? AND receiver_id = ?)
            OR (sender_id = ? AND receiver_id = ?)
         ORDER BY created_at ASC, id ASC`,
        [currentUserId, otherUserId, otherUserId, currentUserId],
        (err, messages) => {
            if (err) {
                return res.status(500).json({
                    success: false,
                    message: "Could not load conversation."
                });
            }
            res.json({ success: true, messages });
        }
    );
});

router.patch("/read/:userId", authMiddleware, (req, res) => {
    const currentUserId = req.user.id;
    const otherUserId = Number(req.params.userId);

    if (!Number.isInteger(otherUserId) || otherUserId <= 0) {
        return res.status(400).json({
            success: false,
            message: "Invalid user ID."
        });
    }

    db.run(
        `UPDATE messages SET is_read = 1
         WHERE sender_id = ? AND receiver_id = ? AND is_read = 0`,
        [otherUserId, currentUserId],
        function (err) {
            if (err) {
                return res.status(500).json({
                    success: false,
                    message: "Could not update messages."
                });
            }
            res.json({ success: true, updated: this.changes });
        }
    );
});

router.get("/groups", authMiddleware, (req, res) => {
    db.all(
        `SELECT groups.id, groups.name, groups.description,
                groups.owner_id, groups.created_at,
                group_members.role
         FROM groups
         INNER JOIN group_members
           ON group_members.group_id = groups.id
         WHERE group_members.user_id = ?
         ORDER BY groups.created_at DESC
         LIMIT 100`,
        [req.user.id],
        (err, groups) => {
            if (err) {
                return res.status(500).json({
                    success: false,
                    message: "Could not load groups."
                });
            }
            res.json({ success: true, groups });
        }
    );
});

router.post("/groups", authMiddleware, (req, res) => {
    const name =
        typeof req.body.name === "string"
            ? req.body.name.trim()
            : "";
    const description =
        typeof req.body.description === "string"
            ? req.body.description.trim()
            : "";

    if (!name) {
        return res.status(400).json({
            success: false,
            message: "Enter a group name."
        });
    }

    db.run(
        `INSERT INTO groups (name, owner_id, description)
         VALUES (?, ?, ?)`,
        [name, req.user.id, description],
        function (err) {
            if (err) {
                return res.status(500).json({
                    success: false,
                    message: "Could not create group."
                });
            }

            const groupId = this.lastID;

            db.run(
                `INSERT INTO group_members
                 (group_id, user_id, role)
                 VALUES (?, ?, 'owner')`,
                [groupId, req.user.id],
                memberError => {
                    if (memberError) {
                        return res.status(500).json({
                            success: false,
                            message: "Group created but member setup failed."
                        });
                    }

                    res.status(201).json({
                        success: true,
                        message: "Group created successfully.",
                        group: {
                            id: groupId,
                            name,
                            description,
                            owner_id: req.user.id
                        }
                    });
                }
            );
        }
    );
});

router.get("/groups/:groupId/messages", authMiddleware, (req, res) => {
    const groupId = Number(req.params.groupId);

    if (!Number.isInteger(groupId) || groupId <= 0) {
        return res.status(400).json({
            success: false,
            message: "Invalid group."
        });
    }

    db.get(
        `SELECT id FROM group_members
         WHERE group_id = ? AND user_id = ?`,
        [groupId, req.user.id],
        (memberError, member) => {
            if (memberError || !member) {
                return res.status(403).json({
                    success: false,
                    message: "You are not a member of this group."
                });
            }

            db.all(
                `SELECT group_messages.id,
                        group_messages.sender_id,
                        group_messages.message,
                        group_messages.attachment_url,
                        group_messages.attachment_type,
                        group_messages.attachment_name,
                        group_messages.created_at,
                        users.username
                 FROM group_messages
                 INNER JOIN users ON users.id = group_messages.sender_id
                 WHERE group_id = ?
                 ORDER BY group_messages.created_at ASC`,
                [groupId],
                (err, messages) => {
                    if (err) {
                        return res.status(500).json({
                            success: false,
                            message: "Could not load group messages."
                        });
                    }
                    res.json({ success: true, messages });
                }
            );
        }
    );
});

router.post("/groups/:groupId/messages", authMiddleware, (req, res) => {
    const groupId = Number(req.params.groupId);
    const {
        message,
        attachmentUrl,
        attachmentType,
        attachmentName
    } = req.body;
    const cleanMessage =
        typeof message === "string" ? message.trim() : "";

    if (!Number.isInteger(groupId) || groupId <= 0 ||
        (!cleanMessage && !attachmentUrl)) {
        return res.status(400).json({
            success: false,
            message: "Enter a valid group message or attachment."
        });
    }

    db.get(
        `SELECT id FROM group_members
         WHERE group_id = ? AND user_id = ?`,
        [groupId, req.user.id],
        (memberError, member) => {
            if (memberError || !member) {
                return res.status(403).json({
                    success: false,
                    message: "You are not a member of this group."
                });
            }

            db.run(
                `INSERT INTO group_messages
                 (group_id, sender_id, message,
                  attachment_url, attachment_type, attachment_name)
                 VALUES (?, ?, ?, ?, ?, ?)`,
                [
                    groupId,
                    req.user.id,
                    cleanMessage,
                    attachmentUrl || null,
                    attachmentType || null,
                    attachmentName || null
                ],
                function (err) {
                    if (err) {
                        return res.status(500).json({
                            success: false,
                            message: "Could not send group message."
                        });
                    }
                    res.status(201).json({
                        success: true,
                        messageId: this.lastID
                    });
                }
            );
        }
    );
});

module.exports = router;
