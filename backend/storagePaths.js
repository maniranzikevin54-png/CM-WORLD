const path = require("path");
const fs = require("fs");
const os = require("os");

// Local: backend folder
// Railway/Render volume: set DATA_DIR to the mounted persistent path.
let DATA_DIR = process.env.DATA_DIR
    ? path.resolve(process.env.DATA_DIR)
    : __dirname;

function ensureWritableDir(dir) {
    fs.mkdirSync(dir, { recursive: true });
    fs.accessSync(dir, fs.constants.W_OK);
    return dir;
}

function buildDirs(baseDir) {
    return {
        databaseDir: path.join(baseDir, "database"),
        uploadsDir: path.join(baseDir, "uploads"),
        chunksDir: path.join(baseDir, "chunks")
    };
}

let dirs;

try {
    dirs = buildDirs(DATA_DIR);
    Object.values(dirs).forEach(ensureWritableDir);
} catch (error) {
    const fallbackBase = path.join(os.tmpdir(), "cm-world-data");
    console.error(
        `DATA_DIR "${DATA_DIR}" is not writable (${error.message}); ` +
        `falling back to ${fallbackBase}`
    );
    DATA_DIR = fallbackBase;
    dirs = buildDirs(DATA_DIR);
    Object.values(dirs).forEach(ensureWritableDir);
}

module.exports = {
    DATA_DIR,
    ...dirs
};