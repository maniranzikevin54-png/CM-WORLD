const assert = require("node:assert/strict");

const baseUrl = "http://localhost:5000";

async function request(path, options = {}) {
    const response = await fetch(baseUrl + path, options);
    const text = await response.text();
    let data = {};

    try {
        data = text ? JSON.parse(text) : {};
    } catch {
        throw new Error("Invalid server response at " + path);
    }

    if (!response.ok) {
        throw new Error(data.message || "Request failed at " + path);
    }

    return data;
}

async function run() {
    const health = await request("/api/health");
    assert.equal(health.status, "Healthy");

    const login = await request("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            identifier: "KevinCM",
            password: "CMWorld123!"
        })
    });
    assert.equal(login.success, true);
    assert.ok(login.token);

    const headers = {
        Authorization: "Bearer " + login.token
    };

    const storage = await request("/api/messages/storage", { headers });
    assert.equal(storage.limit, 3221225472);

    const notifications = await request(
        "/api/notifications",
        { headers }
    );
    assert.equal(notifications.success, true);

    const campaign = await request("/api/commerce/campaigns", {
        method: "POST",
        headers: {
            Authorization: "Bearer " + login.token,
            "Content-Type": "application/json"
        },
        body: JSON.stringify({
            name: "Smoke test campaign",
            goal: "Brand awareness",
            budget: 10
        })
    });
    assert.equal(campaign.success, true);

    console.log("CM WORLD smoke tests passed.");
}

run().catch(error => {
    console.error(error.message);
    process.exit(1);
});
