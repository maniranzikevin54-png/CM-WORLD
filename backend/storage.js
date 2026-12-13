const db = require("./database");

const STORAGE_LIMIT_BYTES =
    Number(process.env.STORAGE_LIMIT_GB || 3) * 1024 * 1024 * 1024;

function getUsage(userId) {
    return new Promise((resolve, reject) => {
        db.get(
            "SELECT COALESCE(SUM(bytes), 0) AS bytes FROM storage_usage WHERE user_id = ?",
            [userId],
            (err, row) => {
                if (err) reject(err);
                else resolve(Number(row?.bytes || 0));
            }
        );
    });
}

function addUsage(userId, fileSize, fileUrl) {
    return new Promise((resolve, reject) => {
        db.run(
            `INSERT INTO storage_usage
             (user_id, bytes, file_url)
             VALUES (?, ?, ?)`,
            [userId, fileSize, fileUrl],
            err => {
                if (err) reject(err);
                else resolve();
            }
        );
    });
}

async function canStore(userId, fileSize) {
    const used = await getUsage(userId);
    return {
        allowed: used + fileSize <= STORAGE_LIMIT_BYTES,
        used,
        limit: STORAGE_LIMIT_BYTES
    };
}

module.exports = {
    STORAGE_LIMIT_BYTES,
    getUsage,
    addUsage,
    canStore
};
