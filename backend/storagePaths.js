const path = require("path");
const fs = require("fs");

// Local: backend folder
// Render: /var/data
const DATA_DIR = process.env.DATA_DIR || __dirname;

const databaseDir = path.join(DATA_DIR, "database");
const uploadsDir = path.join(DATA_DIR, "uploads");
const chunksDir = path.join(DATA_DIR, "chunks");

// Create folders if they do not exist
[databaseDir, uploadsDir, chunksDir].forEach(folder => {
    if (!fs.existsSync(folder)) {
        fs.mkdirSync(folder, { recursive: true });
    }
});

module.exports = {
    DATA_DIR,
    databaseDir,
    uploadsDir,
    chunksDir
};