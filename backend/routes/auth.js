
// =====================================
// CM WORLD AUTHENTICATION SYSTEM
// =====================================

const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");

const db = require("../database");
const authMiddleware = require("../middleware/authMiddleware");

const router = express.Router();

function signAuthToken(userId) {
    if (!process.env.JWT_SECRET) {
        throw new Error("JWT_SECRET is missing.");
    }

    return jwt.sign(
        { id: userId },
        process.env.JWT_SECRET,
        { expiresIn: "1d" }
    );
}

function publicAuthUser(user) {
    return {
        id: user.id,
        email: user.email,
        phone: user.phone,
        username: user.username
    };
}


// =====================================
// CHECK USERNAME AVAILABILITY
// =====================================

router.get("/username/check", (req, res) => {
    const username = String(req.query.username || "").trim();

    if (!/^[a-zA-Z0-9_]{3,30}$/.test(username)) {
        return res.status(400).json({
            success: false,
            available: false,
            message: "Use 3-30 letters, numbers or underscores."
        });
    }

    db.get(
        "SELECT id FROM users WHERE lower(username) = lower(?)",
        [username],
        (err, user) => {
            if (err) {
                return res.status(500).json({
                    success: false,
                    available: false,
                    message: "Could not check username."
                });
            }

            res.json({
                success: true,
                available: !user,
                message: user
                    ? "This username is already taken."
                    : "Username is available."
            });
        }
    );
});


// =====================================
// REGISTER USER
// Email OR Phone OR Username
// =====================================

router.post("/register", async (req, res) => {
    try {
        const { identifier, username: requestedUsername, password, confirmPassword } = req.body;

        if (
            typeof identifier !== "string" ||
            typeof password !== "string" ||
            typeof confirmPassword !== "string" ||
            !identifier.trim() ||
            !password ||
            !confirmPassword
        ) {
            return res.status(400).json({
                success: false,
                message: "All fields are required."
            });
        }

        const value = identifier.trim();
        const username = typeof requestedUsername === "string"
            ? requestedUsername.trim()
            : "";

        const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
        const isPhone = /^\+?[0-9\s()-]{7,20}$/.test(value);
        const identifierIsUsername = /^[a-zA-Z0-9_]{3,30}$/.test(value);

        if (!isEmail && !isPhone) {
            return res.status(400).json({
                success: false,
                message: "Enter a valid email or phone number."
            });
        }

        if (!/^[a-zA-Z0-9_]{3,30}$/.test(username)) {
            return res.status(400).json({
                success: false,
                message: "Username must be 3-30 characters using letters, numbers or underscore."
            });
        }

        if (password.length < 8) {
            return res.status(400).json({
                success: false,
                message: "Password must contain at least 8 characters."
            });
        }

        if (password !== confirmPassword) {
            return res.status(400).json({
                success: false,
                message: "Passwords do not match."
            });
        }

        const email = isEmail ? value.toLowerCase() : null;

        const phone = isPhone
            ? value.replace(/[\s()-]/g, "")
            : null;

        // CHECK EXISTING ACCOUNT

        const existingUser = await new Promise((resolve, reject) => {
            db.get(
                `SELECT id FROM users
                 WHERE lower(email) = ?
                 OR phone = ?
                 OR lower(username) = ?`,
                [
                    email || "",
                    phone || "",
                    username ? username.toLowerCase() : ""
                ],
                (err, row) => {
                    if (err) reject(err);
                    else resolve(row);
                }
            );
        });

        if (existingUser) {
            return res.status(409).json({
                success: false,
                message: "This email, phone or username is already registered."
            });
        }

        // HASH PASSWORD

        const passwordHash = await bcrypt.hash(password, 12);

        // SAVE USER

        const userId = await new Promise((resolve, reject) => {
            db.run(
                `INSERT INTO users
                (email, phone, username, password_hash)
                VALUES (?, ?, ?, ?)`,
                [email, phone, username, passwordHash],
                function (err) {
                    if (err) reject(err);
                    else resolve(this.lastID);
                }
            );
        });

        let token = null;

        try {
            token = signAuthToken(userId);
        } catch (tokenError) {
            console.error("Could not create registration token:", tokenError.message);
        }

        return res.status(201).json({
            success: true,
            message: "CM WORLD account created successfully.",
            ...(token ? { token, accessToken: token } : {}),
            user: publicAuthUser({
                id: userId,
                email,
                phone,
                username
            })
        });

    } catch (error) {
        console.error("Registration error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Registration failed."
        });
    }
});


// =====================================
// LOGIN USER
// Email OR Phone OR Username
// =====================================

router.post("/login", async (req, res) => {
    try {
        const { identifier, password } = req.body;

        if (
            typeof identifier !== "string" ||
            typeof password !== "string" ||
            !identifier.trim() ||
            !password
        ) {
            return res.status(400).json({
                success: false,
                message: "Email, phone or username and password are required."
            });
        }

        const value = identifier.trim();
        const normalized = value.toLowerCase();
        const normalizedPhone = value.replace(/[\s()-]/g, "");

        // FIND USER

        const user = await new Promise((resolve, reject) => {
            db.get(
                `SELECT * FROM users
                 WHERE lower(email) = ?
                 OR phone = ?
                 OR lower(username) = ?`,
                [normalized, normalizedPhone, normalized],
                (err, row) => {
                    if (err) reject(err);
                    else resolve(row);
                }
            );
        });

        if (!user) {
            return res.status(401).json({
                success: false,
                message: "Invalid login details."
            });
        }

        // VERIFY PASSWORD

        const validPassword = await bcrypt.compare(
            password,
            user.password_hash
        );

        if (!validPassword) {
            return res.status(401).json({
                success: false,
                message: "Invalid login details."
            });
        }

        const token = signAuthToken(user.id);

        return res.json({
            success: true,
            message: "Login successful.",
            token,
            accessToken: token,
            user: publicAuthUser(user)
        });

    } catch (error) {
        console.error("Login error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Login failed."
        });
    }
});

// =====================================
// CHANGE PASSWORD
// =====================================

router.post("/change-password", authMiddleware, async (req, res) => {
    try {
        const { currentPassword, newPassword } = req.body || {};

        if (
            typeof currentPassword !== "string" ||
            typeof newPassword !== "string" ||
            newPassword.length < 8
        ) {
            return res.status(400).json({
                success: false,
                message: "Enter your current password and a new password of at least 8 characters."
            });
        }

        if (currentPassword === newPassword) {
            return res.status(400).json({
                success: false,
                message: "The new password must be different."
            });
        }

        const user = await new Promise((resolve, reject) => {
            db.get(
                "SELECT id, password_hash FROM users WHERE id = ?",
                [req.user.id],
                (err, row) => {
                    if (err) reject(err);
                    else resolve(row);
                }
            );
        });

        if (!user) {
            return res.status(404).json({
                success: false,
                message: "Account not found."
            });
        }

        const validPassword = await bcrypt.compare(
            currentPassword,
            user.password_hash
        );

        if (!validPassword) {
            return res.status(401).json({
                success: false,
                message: "Current password is incorrect."
            });
        }

        const passwordHash = await bcrypt.hash(newPassword, 12);

        await new Promise((resolve, reject) => {
            db.run(
                "UPDATE users SET password_hash = ? WHERE id = ?",
                [passwordHash, user.id],
                err => {
                    if (err) reject(err);
                    else resolve();
                }
            );
        });

        return res.json({
            success: true,
            message: "Password changed successfully."
        });

    } catch (error) {
        console.error("Change password error:", error.message);
        return res.status(500).json({
            success: false,
            message: "Could not change password."
        });
    }
});


// =====================================
// VERIFY AUTHENTICATION
// =====================================

router.get("/verify", authMiddleware, async (req, res) => {
    try {
        const user = await new Promise((resolve, reject) => {
            db.get(
                `SELECT id, email, phone, username
                 FROM users
                 WHERE id = ?`,
                [req.user.id],
                (err, row) => {
                    if (err) reject(err);
                    else resolve(row);
                }
            );
        });

        if (!user) {
            return res.status(401).json({
                success: false,
                message: "User account not found."
            });
        }

        return res.json({
            success: true,
            message: "Authentication verified.",
            user
        });

    } catch (error) {
        console.error("Verification error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Token verification failed."
        });
    }
});


// =====================================
// GET USER PROFILE
// GET /api/auth/profile/:userId
// =====================================

router.get("/profile/:userId", authMiddleware, (req, res) => {
    const targetUserId = Number(req.params.userId);
    const currentUserId = req.user.id;

    if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
        return res.status(400).json({
            success: false,
            message: "Invalid user ID."
        });
    }

    db.get(
        `SELECT id, username, email, phone, bio, cover_photo, created_at
         FROM users WHERE id = ?`,
        [targetUserId],
        (err, user) => {
            if (err) {
                return res.status(500).json({
                    success: false,
                    message: "Could not load profile."
                });
            }
            if (!user) {
                return res.status(404).json({
                    success: false,
                    message: "User not found."
                });
            }
            return res.json({
                success: true,
                user
            });
        }
    );
});

// =====================================
// UPDATE USER PROFILE
// PUT /api/auth/profile
// =====================================

router.put("/profile", authMiddleware, (req, res) => {
    const { bio, cover_photo } = req.body || {};
    const userId = req.user.id;

    const cleanBio = typeof bio === "string" ? bio.trim().slice(0, 500) : "";
    const cleanCover = typeof cover_photo === "string" ? cover_photo.trim() : "";

    db.run(
        `UPDATE users SET bio = ?, cover_photo = ? WHERE id = ?`,
        [cleanBio, cleanCover, userId],
        function (err) {
            if (err) {
                return res.status(500).json({
                    success: false,
                    message: "Could not update profile."
                });
            }
            return res.json({
                success: true,
                message: "Profile updated successfully."
            });
        }
    );
});


// =====================================
// EXPORT ROUTER
// =====================================

module.exports = router;
