
// ========================================
// CM WORLD - JAVASCRIPT
// ========================================


// ========================================
// CONFIGURATION
// ========================================

const isLocalHost =
    ["localhost", "127.0.0.1"].includes(window.location.hostname);

const configuredApiOrigin =
    typeof window.CM_WORLD_API_ORIGIN === "string"
        ? window.CM_WORLD_API_ORIGIN.trim().replace(/\/+$/, "")
        : "";

const SERVER_ORIGIN =
    configuredApiOrigin ||
    (window.location.protocol === "file:" || isLocalHost
        ? "http://localhost:5000"
        : window.location.origin);

const AUTH_API = SERVER_ORIGIN + "/api/auth";
const MESSAGE_API = SERVER_ORIGIN + "/api/messages";

function resolveMediaUrl(url) {
    if (!url) return "";
    if (url.startsWith("http://") || url.startsWith("https://")) {
        return url;
    }
    return SERVER_ORIGIN + url;
}

const TOKEN_KEY = "cmworld_token";
const USER_KEY = "cmworld_user";

let currentUser = null;
let selectedUser = null;
let messageRefreshTimer = null;
let realtimeSocket = null;
let peerConnection = null;
let localCallStream = null;
let incomingCall = null;
let activeGroupId = null;
let pendingChatAttachment = null;


// ========================================
// HTML ELEMENTS
// ========================================

const authPage = document.getElementById("authPage");
const dashboard = document.getElementById("dashboard");

const authMessage = document.getElementById("authMessage");
const postFeedback = document.getElementById("postFeedback");
const messageFeedback = document.getElementById("messageFeedback");


// ========================================
// API REQUEST
// ========================================

async function apiRequest(endpoint, payload = null, method = "POST", api = AUTH_API) {

    const options = {
        method,
        credentials: "same-origin",
        cache: "no-store",
        headers: {
            "Accept": "application/json"
        }
    };

    const token = sessionStorage.getItem(TOKEN_KEY);

    if (token) {
        options.headers.Authorization = "Bearer " + token;
    }

    if (payload !== null) {
        options.headers["Content-Type"] = "application/json";
        options.body = JSON.stringify(payload);
    }

    let response;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    options.signal = controller.signal;

    try {
        response = await fetch(api + endpoint, options);
    } catch (error) {
        if (error.name === "AbortError") {
            throw new Error("The request timed out. Try again.");
        }
        throw new Error("Cannot connect to CM WORLD. Check your connection and refresh.");
    } finally {
        clearTimeout(timeout);
    }

    const responseText = await response.text();

    let data;

    try {
        data = responseText ? JSON.parse(responseText) : {};
    } catch {
        const contentType = response.headers.get("content-type") || "unknown";
        throw new Error(
            "Server returned an invalid response (" +
            response.status + ", " + contentType +
            "). Please open the full CM WORLD app URL and refresh."
        );
    }

    if (!response.ok) {
        if (response.status === 401) {
            sessionStorage.removeItem(TOKEN_KEY);
            sessionStorage.removeItem(USER_KEY);
        }
        const statusMessage = {
            400: "Invalid request.",
            401: "Please log in again.",
            403: "You do not have permission for this request.",
            404: "The service was not found.",
            409: "This action conflicts with an existing record.",
            429: "Too many requests. Wait and try again.",
            500: "The server encountered an error.",
            503: "The service is temporarily unavailable."
        }[response.status];

        throw new Error(
            data.message ||
            statusMessage ||
            `Request failed (${response.status}).`
        );
    }

    return data;
}


async function loadPosts() {

    if (!postsContainer) return;

    try {
        const data = await apiRequest(
            "",
            null,
            "GET",
            SERVER_ORIGIN + "/api/posts"
        );

        const posts = data.posts || [];
        postsContainer.replaceChildren();

        for (const postData of posts) {
            const post = document.createElement("article");
            post.className = "post card";
            post.dataset.postId = postData.id;

            const header = document.createElement("header");
            header.className = "post-header";

            const avatar = document.createElement("span");
            avatar.className = "post-avatar";
            const postName =
                postData.username ||
                "CM WORLD Member";
            avatar.textContent =
                postName.charAt(0).toUpperCase();

            const author = document.createElement("div");
            author.className = "post-author";

            const title = document.createElement("h3");
            title.textContent = postName;

            const meta = document.createElement("small");
            meta.textContent =
                postData.created_at || "Just now";

            author.append(title, meta);

            const menu = document.createElement("button");
            menu.type = "button";
            menu.className = "post-menu";
            menu.textContent = "⋯";
            menu.setAttribute("aria-label", "Post options");

            header.append(avatar, author, menu);
            post.append(header);

            const paragraph = document.createElement("p");
            paragraph.textContent = postData.content;

            if (postData.media_url) {
                if (postData.media_type === "video") {
                    const video = document.createElement("video");
                    video.src =
                        postData.media_url?.startsWith("http")
                            ? postData.media_url
                            : SERVER_ORIGIN + postData.media_url;
                    video.controls = true;
                    video.playsInline = true;
                    video.className = "post-media";
                    post.appendChild(video);
                } else {
                    const image = document.createElement("img");
                    image.src =
                        postData.media_url?.startsWith("http")
                            ? postData.media_url
                            : SERVER_ORIGIN + postData.media_url;
                    image.alt = "Post media";
                    image.className = "post-media";
                    image.onerror = () => {
                        image.remove();
                        const placeholder =
                            document.createElement("div");
                        placeholder.className =
                            "post-media-placeholder";
                        placeholder.textContent =
                            "Photo unavailable";
                        post.insertBefore(
                            placeholder,
                            paragraph
                        );
                    };
                    post.appendChild(image);
                }
            }

            post.appendChild(paragraph);

            const reactions = document.createElement("div");
            reactions.className = "post-reactions";

            const likeButton = document.createElement("button");
            likeButton.type = "button";
            likeButton.className = "reaction-btn like-btn";
            likeButton.innerHTML =
                '<span class="reaction-icon">👍</span>' +
                '<span class="reaction-count">0</span>';
            likeButton.setAttribute("aria-label", "Like this post");

            const commentButton = document.createElement("button");
            commentButton.type = "button";
            commentButton.className = "reaction-btn comment-btn";
            commentButton.innerHTML =
                '<span class="reaction-icon">💬</span>' +
                '<span class="reaction-count">0</span>';
            commentButton.setAttribute("aria-label", "Comment on this post");

            const shareButton = document.createElement("button");
            shareButton.type = "button";
            shareButton.className = "reaction-btn share-btn";
            shareButton.innerHTML =
                '<span class="reaction-icon">➤</span>' +
                '<span class="reaction-count">Share</span>';
            shareButton.setAttribute("aria-label", "Share this post");

            reactions.append(likeButton, commentButton, shareButton);
            post.appendChild(reactions);

            const commentsSection = document.createElement("div");
            commentsSection.className = "post-comments hidden";
            commentsSection.dataset.postId = postData.id;

            const commentInputWrap = document.createElement("div");
            commentInputWrap.className = "comment-input-wrap";

            const commentInput = document.createElement("input");
            commentInput.type = "text";
            commentInput.className = "comment-input";
            commentInput.placeholder = "Write a comment...";
            commentInput.maxLength = 1000;

            const commentSend = document.createElement("button");
            commentSend.type = "button";
            commentSend.className = "comment-send";
            commentSend.textContent = "Post";

            commentInputWrap.append(commentInput, commentSend);
            commentsSection.appendChild(commentInputWrap);

            const commentsList = document.createElement("div");
            commentsList.className = "comments-list";
            commentsSection.appendChild(commentsList);

            post.appendChild(commentsSection);

            postsContainer.appendChild(post);

            await initPostInteractions(post, postData);
        }

    } catch (error) {
        showPostFeedback(error.message);
    }
}

async function initPostInteractions(post, postData) {
    const postId = postData.id;
    const likeBtn = post.querySelector(".like-btn");
    const likeCount = likeBtn.querySelector(".reaction-count");
    const commentBtn = post.querySelector(".comment-btn");
    const commentCount = commentBtn.querySelector(".reaction-count");
    const commentsSection = post.querySelector(".post-comments");
    const commentsList = commentsSection.querySelector(".comments-list");
    const commentInput = commentsSection.querySelector(".comment-input");
    const commentSend = commentsSection.querySelector(".comment-send");

    async function loadReactionCounts() {
        try {
            const data = await apiRequest(
                "/likes/" + postId,
                null,
                "GET",
                SERVER_ORIGIN + "/api/interactions"
            );

            const total = data.total || 0;
            const userReaction = data.userReaction || null;

            likeCount.textContent = total;
            if (userReaction) {
                likeBtn.classList.add("active");
                likeBtn.querySelector(".reaction-icon").textContent = "❤️";
            } else {
                likeBtn.classList.remove("active");
                likeBtn.querySelector(".reaction-icon").textContent = "👍";
            }

            const commentsData = await apiRequest(
                "/comments/" + postId,
                null,
                "GET",
                SERVER_ORIGIN + "/api/interactions"
            );

            const comments = commentsData.comments || [];
            commentCount.textContent = comments.length;
            commentsList.replaceChildren();

            comments.forEach(c => {
                const item = document.createElement("div");
                item.className = "comment-item";

                const header = document.createElement("div");
                header.className = "comment-header";

                const name = document.createElement("strong");
                name.textContent = c.username || c.email || c.phone || "CM WORLD Member";

                const time = document.createElement("small");
                time.textContent = c.created_at || "";

                header.append(name, time);

                const body = document.createElement("p");
                body.textContent = c.comment;

                item.append(header, body);
                commentsList.appendChild(item);
            });
        } catch (error) {
            console.error("Failed to load interactions:", error.message);
        }
    }

    await loadReactionCounts();

    likeBtn.addEventListener("click", async function() {
        try {
            const data = await apiRequest(
                "/like",
                { postId: postId, reaction: "like" },
                "POST",
                SERVER_ORIGIN + "/api/interactions"
            );

            await loadReactionCounts();
        } catch (error) {
            showPostFeedback(error.message);
        }
    });

    commentBtn.addEventListener("click", function() {
        const hidden = commentsSection.classList.toggle("hidden");
        if (!hidden) {
            commentInput.focus();
        }
    });

    commentSend.addEventListener("click", async function() {
        const text = commentInput.value.trim();
        if (!text) return;

        try {
            const data = await apiRequest(
                "/comment",
                { postId: postId, comment: text },
                "POST",
                SERVER_ORIGIN + "/api/interactions"
            );

            commentInput.value = "";
            await loadReactionCounts();
        } catch (error) {
            showPostFeedback(error.message);
        }
    });

    commentInput.addEventListener("keydown", function(event) {
        if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            commentSend.click();
        }
    });
}


// ========================================
// DISPLAY MESSAGES
// ========================================

function showMessage(text) {
    if (authMessage) {
        authMessage.textContent = text;
    }
}

function showPostFeedback(text) {
    if (postFeedback) {
        postFeedback.textContent = text;
    }
}

function showChatFeedback(text) {
    if (messageFeedback) {
        messageFeedback.textContent = text;
    }
}


// ========================================
// AUTHENTICATION PAGE NAVIGATION
// ========================================

const authForms = [
    "signupForm",
    "loginForm",
    "forgotForm",
    "verifyForm",
    "resetForm"
];

function showPage(page) {

    if (page === "dashboard") {

        authPage.classList.add("hidden");
        dashboard.classList.remove("hidden");

        showDashboardPanel("dashboardHome");
        loadProfile();

        return;
    }

    authPage.classList.remove("hidden");
    dashboard.classList.add("hidden");

    authForms.forEach(id => {
        const form = document.getElementById(id);

        if (form) {
            form.classList.add("hidden");
        }
    });

    const selectedForm = document.getElementById(page + "Form");

    if (selectedForm) {
        selectedForm.classList.remove("hidden");
    }

    showMessage("");
}


// ========================================
// DASHBOARD NAVIGATION
// ========================================

const dashboardPanels = document.querySelectorAll(".dashboard-panel");
const menuButtons = document.querySelectorAll(".menu-btn");

function showDashboardPanel(panelId) {

    const selectedPanel = document.getElementById(panelId);

    if (!selectedPanel || !selectedPanel.classList.contains("dashboard-panel")) {
        console.warn("Dashboard panel not found:", panelId);
        return;
    }

    dashboardPanels.forEach(panel => {
        panel.classList.add("hidden");
    });

    selectedPanel.classList.remove("hidden");

    menuButtons.forEach(button => {

        button.classList.remove("active");

        if (button.dataset.section === panelId) {
            button.classList.add("active");
        }

    });

    document.querySelectorAll("[data-section].mobile-menu-grid button, .mobile-menu-grid button").forEach(button => {
        button.addEventListener("click", function() {
            showDashboardPanel(this.dataset.section);
        });
    });

    document.querySelectorAll(".mobile-back").forEach(button => {
        button.addEventListener("click", function() {
            showDashboardPanel(this.dataset.section);
        });
    });

    document.querySelectorAll(".friends-tabs button").forEach(button => {
        button.addEventListener("click", function() {

            document.querySelectorAll(".friends-tabs button")
                .forEach(item => item.classList.remove("active"));

            this.classList.add("active");

            const friendsSection =
                document.querySelector(".friends-section");
            const suggestionsSection =
                document.querySelector(".suggestions-section");
            const requestsSection =
                document.querySelector(".friend-requests-section");

            const friendsTab = this.dataset.friendTab === "friends";

            friendsSection?.classList.toggle("hidden", !friendsTab);
            suggestionsSection?.classList.toggle("hidden", friendsTab);
            requestsSection?.classList.toggle("hidden", friendsTab);

        });
    });

    document.getElementById("reelsCameraButton")?.addEventListener("click", function() {
        document.getElementById("shortVideoInput")?.click();
    });

    document.getElementById("reelsProfileButton")?.addEventListener("click", function() {
        showDashboardPanel("dashboardProfile");
    });

    document.querySelectorAll(".mobile-nav-button").forEach(button => {

        button.addEventListener("click", function() {

            if (navigator.vibrate) navigator.vibrate(10);

            document.querySelectorAll(".mobile-nav-button")
                .forEach(item => item.classList.remove("active"));

            this.classList.add("active");
            showDashboardPanel(this.dataset.section);

        });

    });

    document.querySelectorAll(".mobile-top-action, .mobile-top-brand").forEach(button => {
        button.addEventListener("click", function(event) {
            event.preventDefault();

            if (this.id === "openMobileMenu") {
                showDashboardPanel("dashboardMenu");
            } else if (this.dataset.section) {
                showDashboardPanel(this.dataset.section);
            }
        });
    });

    if (panelId === "dashboardMessage") {
        loadUsers();
    }

    if (panelId === "dashboardFriends") {
        loadFriends();
    }

    if (panelId === "dashboardHome") {
        loadPosts();
    }

    if (panelId === "dashboardShorts") {
        loadShorts();
    }

    if (panelId === "dashboardBusiness") {
        loadMarketplace();
    }

    if (panelId === "dashboardProfile") {
        loadUserProfile();
        loadProfile();
    }

    if (panelId === "dashboardHome") {
        loadUserProfile();
        loadPosts();
    }

    if (panelId === "dashboardShorts") {
        loadShorts();
    }

    if (panelId === "dashboardGroups") {
        loadGroups();
    }

    if (panelId === "dashboardSettings") {
        loadStorageUsage();
    }

    if (panelId === "dashboardNotifications") {
        loadNotifications();
    }

    if (panelId !== "dashboardMessage") {
        stopMessageRefresh();
    }
}


menuButtons.forEach(button => {

    button.addEventListener("click", function(event) {

        event.preventDefault();

        showDashboardPanel(this.dataset.section);

    });

});


// ========================================
// AUTHENTICATION NAVIGATION BUTTONS
// ========================================

document.getElementById("showLogin").onclick = () => {
    showPage("login");
};

document.getElementById("showSignup").onclick = () => {
    showPage("signup");
};

document.getElementById("showForgot").onclick = () => {
    showPage("forgot");
};

document.getElementById("backLogin").onclick = () => {
    showPage("login");
};

function getAuthToken(data) {
    if (!data || typeof data !== "object") return "";

    return (
        data.token ||
        data.accessToken ||
        data.authToken ||
        data.sessionToken ||
        data.data?.token ||
        data.data?.accessToken ||
        data.user?.token ||
        ""
    );
}

function startAuthenticatedSession(token, user) {
    sessionStorage.setItem(TOKEN_KEY, token);

    currentUser = user || {};
    sessionStorage.setItem(USER_KEY, JSON.stringify(currentUser));

    updateWelcome();
    showPage("dashboard");
    initRealtime();
    loadPosts();

    if (sessionStorage.getItem("cmworld_friend_onboarding") === "true") {
        openFriendOnboarding();
    }
}


// ========================================
// SIGN UP
// ========================================

const signupUsername = document.getElementById("signupUsername");
const usernameAvailability =
    document.getElementById("usernameAvailability");
let usernameCheckTimer = null;

signupUsername?.addEventListener("input", function() {
    const username = this.value.trim();

    clearTimeout(usernameCheckTimer);

    if (!username) {
        usernameAvailability.textContent = "";
        return;
    }

    if (!/^[a-zA-Z0-9_]{3,30}$/.test(username)) {
        usernameAvailability.textContent =
            "Use 3-30 letters, numbers or underscore.";
        usernameAvailability.className = "field-feedback unavailable";
        return;
    }

    usernameAvailability.textContent = "Checking...";
    usernameAvailability.className = "field-feedback";

    usernameCheckTimer = setTimeout(async () => {
        try {
            const data = await apiRequest(
                "/username/check?username=" +
                    encodeURIComponent(username),
                null,
                "GET",
                AUTH_API
            );

            usernameAvailability.textContent = data.message;
            usernameAvailability.className =
                "field-feedback " +
                (data.available ? "available" : "unavailable");
        } catch (error) {
            usernameAvailability.textContent = error.message;
            usernameAvailability.className =
                "field-feedback unavailable";
        }
    }, 350);
});

document.getElementById("signupForm").onsubmit = async function(event) {

    event.preventDefault();

    const identifier = document.getElementById("signupIdentifier").value.trim();
    const username = document.getElementById("signupUsername").value.trim();

    const password = document.getElementById("signupPassword").value;

    const confirmPassword = document.getElementById("confirmPassword").value;

    const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier);

    const isPhone = /^\+?[0-9\s()-]{7,20}$/.test(identifier);

    if (!isEmail && !isPhone) {
        showMessage("Enter a valid email address or phone number.");
        return;
    }

    if (!/^[a-zA-Z0-9_]{3,30}$/.test(username)) {
        showMessage("Username must be 3-30 characters using letters, numbers or underscore.");
        return;
    }

    if (password.length < 8) {
        showMessage("Password must contain at least 8 characters.");
        return;
    }

    if (password !== confirmPassword) {
        showMessage("Passwords do not match.");
        return;
    }

    const button = this.querySelector('[type="submit"]');

    button.disabled = true;

    try {

        showMessage("Creating your CM WORLD account...");

        const data = await apiRequest("/register", {
            identifier,
            username,
            password,
            confirmPassword
        });

        const token = getAuthToken(data);

        sessionStorage.setItem("cmworld_friend_onboarding", "true");

        if (token) {
            this.reset();
            startAuthenticatedSession(token, data.user || {
                email: identifier,
                username
            });
            return;
        }

        this.reset();

        showPage("login");

        showMessage(data.message || "Account created successfully. Please log in.");

    } catch (error) {

        showMessage(error.message);

    } finally {

        button.disabled = false;

    }

};


// ========================================
// LOGIN
// ========================================

document.getElementById("loginForm").onsubmit = async function(event) {

    event.preventDefault();

    const identifier = document.getElementById("loginIdentifier").value.trim();

    const password = document.getElementById("loginPassword").value;

    if (!identifier || !password) {
        showMessage("Enter your login details.");
        return;
    }

    const button = this.querySelector('[type="submit"]');

    button.disabled = true;

    try {

        showMessage("Logging into CM WORLD...");

        const data = await apiRequest("/login", {
            identifier,
            password
        });

        const token = getAuthToken(data);

        if (!token) {
            throw new Error(
                data.message ||
                "Login succeeded but the server did not return a token. Please refresh the page and try again."
            );
        }

        this.reset();

        startAuthenticatedSession(token, data.user || currentUser);

    } catch (error) {

        showMessage(error.message);

    } finally {

        button.disabled = false;

    }

};


async function openFriendOnboarding() {
    const modal = document.getElementById("friendOnboarding");
    const people = document.getElementById("onboardingPeople");

    if (!modal || !people) return;

    modal.classList.remove("hidden");
    people.textContent = "Loading people...";

    try {
        const data = await apiRequest(
            "/users",
            null,
            "GET",
            MESSAGE_API
        );

        const users = (data.users || []).slice(0, 8);
        people.replaceChildren();

        if (!users.length) {
            people.innerHTML =
                '<p class="people-empty">No suggestions yet.</p>';
            return;
        }

        users.forEach(user => {
            const row = document.createElement("div");
            row.className = "onboarding-person";

            const name =
                user.username ||
                user.email ||
                user.phone ||
                "CM WORLD Member";

            const avatar = document.createElement("span");
            avatar.textContent = name.charAt(0).toUpperCase();

            const copy = document.createElement("div");
            copy.innerHTML =
                "<strong>" +
                name +
                "</strong><small>" +
                (user.phone || user.email || "CM WORLD Member") +
                "</small>";

            const add = document.createElement("button");
            add.type = "button";
            add.textContent = "Add";

            add.addEventListener("click", async function() {
                this.disabled = true;

                try {
                    await apiRequest(
                        "/friends/request",
                        { receiverId: user.id },
                        "POST",
                        MESSAGE_API
                    );
                    this.textContent = "Sent";
                } catch (error) {
                    this.disabled = false;
                    this.textContent = "Retry";
                }
            });

            row.append(avatar, copy, add);
            people.appendChild(row);
        });

        try {
            const friendData = await apiRequest(
                "/friends",
                null,
                "GET",
                MESSAGE_API
            );

            if (friendData.requests?.length) {
                const requestTitle = document.createElement("h3");
                requestTitle.textContent = "Friend requests";
                people.appendChild(requestTitle);

                friendData.requests.forEach(request => {
                    const row = document.createElement("div");
                    row.className = "onboarding-person";

                    const name =
                        request.username ||
                        request.email ||
                        request.phone ||
                        "CM WORLD Member";

                    const avatar = document.createElement("span");
                    avatar.textContent = name.charAt(0).toUpperCase();

                    const copy = document.createElement("div");
                    copy.innerHTML =
                        "<strong>" + name +
                        "</strong><small>Wants to be your friend</small>";

                    const actions = document.createElement("div");
                    actions.className = "onboarding-request-actions";

                    const accept = document.createElement("button");
                    accept.type = "button";
                    accept.textContent = "Accept";

                    const ignore = document.createElement("button");
                    ignore.type = "button";
                    ignore.textContent = "Ignore";

                    async function respond(action) {
                        accept.disabled = true;
                        ignore.disabled = true;

                        await apiRequest(
                            "/friends/respond",
                            { requesterId: request.id, action },
                            "POST",
                            MESSAGE_API
                        );

                        row.remove();
                        await loadFriends();
                    }

                    accept.addEventListener("click", () => respond("accept"));
                    ignore.addEventListener("click", () => respond("reject"));

                    actions.append(accept, ignore);
                    row.append(avatar, copy, actions);
                    people.appendChild(row);
                });
            }
        } catch {
            // Suggestions are still usable if requests cannot be loaded.
        }

    } catch (error) {
        people.textContent = error.message;
    }
}

function closeFriendOnboarding() {
    document.getElementById("friendOnboarding")
        ?.classList.add("hidden");
    sessionStorage.removeItem("cmworld_friend_onboarding");
    localStorage.setItem("cmworld_friend_onboarding_complete", "true");
}

document.getElementById("skipOnboarding")
    ?.addEventListener("click", closeFriendOnboarding);

document.getElementById("finishOnboarding")
    ?.addEventListener("click", closeFriendOnboarding);


// ========================================
// UPDATE USER NAME
// ========================================

function updateWelcome() {

    const welcome = document.getElementById("userWelcome");

    if (!welcome) return;

    const name =
        currentUser?.username ||
        currentUser?.email ||
        currentUser?.phone ||
        "CM WORLD Member";

    welcome.textContent = name;

}


// ========================================
// PROFILE, THEME AND NOTIFICATIONS
// ========================================

const THEME_KEY = "cmworld_theme";
const PROFILE_KEY = "cmworld_profile";

function applyTheme(theme) {

    const dark = theme === "dark";

    document.body.classList.toggle("dark-theme", dark);

    const themeToggle = document.getElementById("themeToggle");

    if (themeToggle) {
        themeToggle.textContent = dark ? "☀️" : "🌙";
        themeToggle.setAttribute(
            "aria-label",
            dark ? "Switch to light mode" : "Switch to dark mode"
        );
    }

    const appearanceDescription =
        document.getElementById("appearanceDescription");

    if (appearanceDescription) {
        appearanceDescription.textContent =
            dark
                ? "Dark mode is currently active"
                : "Light mode is currently active";
    }

    document.querySelector(".settings-switch")
        ?.classList.toggle("active", dark);

}

function toggleTheme() {

    const theme =
        document.body.classList.contains("dark-theme")
            ? "light"
            : "dark";

    localStorage.setItem(THEME_KEY, theme);
    applyTheme(theme);

}

function loadProfile() {

    let profile = {};

    try {
        profile = JSON.parse(localStorage.getItem(PROFILE_KEY)) || {};
    } catch {
        profile = {};
    }

    const displayName =
        profile.displayName ||
        currentUser?.username ||
        currentUser?.email ||
        currentUser?.phone ||
        "CM WORLD Member";

    const profileName = document.getElementById("profileName");
    const profileHandle = document.getElementById("profileHandle");
    const profileAvatar = document.getElementById("profileAvatar");
    const profileCover = document.getElementById("profileCover");
    const displayNameInput = document.getElementById("profileDisplayName");
    const bioInput = document.getElementById("profileBio");

    if (profileName) profileName.textContent = displayName;
    if (profileHandle) {
        const handle = displayName.toLowerCase().replace(/[^a-z0-9]/g, "");
        profileHandle.textContent = "@" + (handle || "cmworldmember");
    }
    if (profileAvatar) {
        profileAvatar.src =
            profile.avatar ||
            "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Crect width='160' height='160' fill='%2300b86b'/%3E%3Ctext x='80' y='92' text-anchor='middle' font-size='62' fill='white'%3EC%3C/text%3E%3C/svg%3E";
    }
    const headerProfileAvatar = document.getElementById("headerProfileAvatar");
    if (headerProfileAvatar) {
        headerProfileAvatar.src =
            profile.avatar ||
            "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='34' height='34'%3E%3Crect width='34' height='34' fill='%2300b86b'/%3E%3Ctext x='17' y='23' text-anchor='middle' font-size='16' fill='white'%3EC%3C/text%3E%3C/svg%3E";
    }
    const sidebarProfileAvatar =
        document.getElementById("sidebarProfileAvatar");
    const sidebarProfileName =
        document.getElementById("sidebarProfileName");

    if (sidebarProfileAvatar) {
        sidebarProfileAvatar.src =
            profile.avatar ||
            "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='42' height='42'%3E%3Crect width='42' height='42' fill='%2300b86b'/%3E%3Ctext x='21' y='28' text-anchor='middle' font-size='20' fill='white'%3EC%3C/text%3E%3C/svg%3E";
    }

    if (sidebarProfileName) {
        sidebarProfileName.textContent = displayName;
    }
    const menuProfileAvatar = document.getElementById("menuProfileAvatar");
    const menuProfileName = document.getElementById("menuProfileName");

    if (menuProfileAvatar) {
        menuProfileAvatar.src =
            profile.avatar ||
            "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='52' height='52'%3E%3Crect width='52' height='52' fill='%2300b86b'/%3E%3Ctext x='26' y='34' text-anchor='middle' font-size='24' fill='white'%3EC%3C/text%3E%3C/svg%3E";
    }

    if (menuProfileName) menuProfileName.textContent = displayName;
    if (profileCover && profile.cover) {
        profileCover.style.backgroundImage = `url("${profile.cover}")`;
    }
    const composerAvatar = document.getElementById("composerAvatar");
    if (composerAvatar) {
        composerAvatar.textContent =
            (displayName || "CM").trim().charAt(0).toUpperCase();
    }
    if (displayNameInput) displayNameInput.value = displayName;
    if (bioInput) bioInput.value = profile.bio || "";

}

function saveProfile() {

    let profile = {};

    try {
        profile = JSON.parse(localStorage.getItem(PROFILE_KEY)) || {};
    } catch {
        profile = {};
    }

    profile.displayName =
        document.getElementById("profileDisplayName").value.trim();

    profile.bio =
        document.getElementById("profileBio").value.trim();

    localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
    loadProfile();
    updateWelcome();

}

function readImage(file, callback) {

    if (!file || !file.type.startsWith("image/")) return;
    if (file.size > 5 * 1024 * 1024) {
        showMessage("Profile images must be smaller than 5 MB.");
        return;
    }

    const reader = new FileReader();
    reader.onload = () => callback(reader.result);
    reader.readAsDataURL(file);

}

document.getElementById("themeToggle")?.addEventListener("click", toggleTheme);
document.getElementById("settingsTheme")?.addEventListener("click", toggleTheme);

document.getElementById("notificationButton")?.addEventListener("click", function() {
    const count = document.getElementById("notificationCount");
    if (count) count.classList.add("hidden");
    showDashboardPanel("dashboardNotifications");
});

document.getElementById("headerProfile")?.addEventListener("click", function() {
    showDashboardPanel("dashboardProfile");
});

document.getElementById("editAvatarButton")?.addEventListener("click", function() {
    document.getElementById("profilePictureInput").click();
});

document.getElementById("editCoverButton")?.addEventListener("click", function() {
    document.getElementById("coverPhotoInput").click();
});

document.getElementById("profilePictureInput")?.addEventListener("change", function() {

    readImage(this.files[0], image => {
        let profile = {};
        try { profile = JSON.parse(localStorage.getItem(PROFILE_KEY)) || {}; } catch {}
        profile.avatar = image;
        localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
        loadProfile();
    });

});

document.getElementById("coverPhotoInput")?.addEventListener("change", function() {

    readImage(this.files[0], image => {
        let profile = {};
        try { profile = JSON.parse(localStorage.getItem(PROFILE_KEY)) || {}; } catch {}
        profile.cover = image;
        localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
        loadProfile();
    });

});

document.getElementById("editProfileButton")?.addEventListener("click", function() {
    document.getElementById("profileForm").classList.toggle("hidden");
});

document.getElementById("profileForm")?.addEventListener("submit", function(event) {
    event.preventDefault();
    saveProfile();
    this.classList.add("hidden");
});

document.querySelectorAll(".settings-row[data-section]").forEach(row => {
    row.addEventListener("click", function() {
        showDashboardPanel(this.dataset.section);
    });
});

const settingsSearch = document.getElementById("settingsSearch");

settingsSearch?.addEventListener("input", function() {

    const query = this.value.trim().toLowerCase();
    let visibleCount = 0;

    document.querySelectorAll(".settings-row").forEach(row => {
        const matches =
            !query ||
            (row.dataset.setting || "").includes(query) ||
            row.textContent.toLowerCase().includes(query);

        row.classList.toggle("hidden", !matches);
        if (matches) visibleCount++;
    });

    document.getElementById("settingsNoResults")
        ?.classList.toggle("hidden", visibleCount > 0);

});

document.getElementById("settingsLogout")?.addEventListener("click", function() {

    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(USER_KEY);
    currentUser = null;
    selectedUser = null;
    stopMessageRefresh();

    if (typeof messageInput !== "undefined") messageInput.disabled = true;
    if (typeof sendMessageButton !== "undefined") sendMessageButton.disabled = true;

    showPage("login");
    showMessage("You have logged out successfully.");

});

const settingsModal = document.getElementById("settingsModal");
const settingsModalTitle = document.getElementById("settingsModalTitle");
const settingsModalContent = document.getElementById("settingsModalContent");
const settingsModalFeedback = document.getElementById("settingsModalFeedback");

function openSettingsModal(title, content) {

    if (!settingsModal || !settingsModalTitle || !settingsModalContent) return;

    settingsModalTitle.textContent = title;
    settingsModalContent.innerHTML = content;
    settingsModalFeedback.textContent = "";
    settingsModal.classList.remove("hidden");

}

function closeSettingsModal() {

    if (settingsModal) settingsModal.classList.add("hidden");

}

function getPreference(key, defaultValue) {

    const stored = localStorage.getItem(key);

    if (stored === null) return defaultValue;
    return stored === "true";

}

function preferenceToggle(key, title, description, defaultValue) {

    const active = getPreference(key, defaultValue);

    return `
        <div class="settings-option">
            <span class="settings-option-copy">
                <strong>${title}</strong>
                <small>${description}</small>
            </span>
            <button type="button" class="toggle-control ${active ? "active" : ""}"
                data-preference="${key}" aria-pressed="${active}">
                <i></i>
            </button>
        </div>
    `;

}

function bindPreferenceToggles() {

    settingsModalContent.querySelectorAll("[data-preference]").forEach(toggle => {

        toggle.addEventListener("click", function() {

            const active = this.getAttribute("aria-pressed") !== "true";

            this.setAttribute("aria-pressed", String(active));
            this.classList.toggle("active", active);
            localStorage.setItem(this.dataset.preference, String(active));

            if (navigator.vibrate) navigator.vibrate(20);

            settingsModalFeedback.textContent = "Setting saved.";

        });

    });

}

document.getElementById("privacySettings")?.addEventListener("click", function() {

    openSettingsModal("Privacy", `
        ${preferenceToggle("cmworld_private_profile", "Private profile", "Only approved people can see your full profile", false)}
        ${preferenceToggle("cmworld_friend_requests", "Friend requests", "Allow people to send you friend requests", true)}
        ${preferenceToggle("cmworld_message_requests", "Message requests", "Allow new people to send you messages", true)}
        ${preferenceToggle("cmworld_online_status", "Online status", "Show when you are active", true)}
    `);

    bindPreferenceToggles();

});

document.querySelectorAll(".settings-row[data-setting]").forEach(row => {

    row.addEventListener("click", function() {
        if (navigator.vibrate) navigator.vibrate(10);
    });

});

document.querySelector('[data-setting="notifications alerts updates"]')
    ?.addEventListener("click", function() {

        openSettingsModal("Notifications", `
            ${preferenceToggle("cmworld_notify_messages", "Messages", "New chat messages", true)}
            ${preferenceToggle("cmworld_notify_posts", "Posts", "Likes and comments on posts", true)}
            ${preferenceToggle("cmworld_notify_friends", "Friends", "Friend requests and updates", true)}
            ${preferenceToggle("cmworld_notify_marketing", "Marketing", "Campaign and business updates", false)}
        `);

        bindPreferenceToggles();

    });

async function loadStorageUsage() {
    try {
        const data = await apiRequest(
            "/storage",
            null,
            "GET",
            MESSAGE_API
        );
        const usedGb = (data.used / (1024 * 1024 * 1024)).toFixed(2);
        const limitGb = (data.limit / (1024 * 1024 * 1024)).toFixed(0);
        const text = document.getElementById("storageUsageText");
        if (text) {
            text.textContent = usedGb + " GB of " + limitGb + " GB used";
        }
        return data;
    } catch {
        return null;
    }
}

document.getElementById("storageSettings")?.addEventListener("click", async function() {
    const data = await loadStorageUsage();
    const used = data
        ? (data.used / (1024 * 1024 * 1024)).toFixed(2)
        : "0";
    const percent = data
        ? Math.min(100, Math.round(data.used / data.limit * 100))
        : 0;

    openSettingsModal("Storage", `
        <div class="settings-option">
            <span class="settings-option-copy">
                <strong>${used} GB used</strong>
                <small>3 GB total storage · ${percent}% used</small>
            </span>
        </div>
    `);
});

document.getElementById("securitySettings")?.addEventListener("click", function() {

    openSettingsModal("Password and Security", `
        <form id="changePasswordForm" class="settings-form">
            <label for="currentPassword">Current password</label>
            <input id="currentPassword" type="password"
                autocomplete="current-password" minlength="8" required>
            <label for="newPasswordSetting">New password</label>
            <input id="newPasswordSetting" type="password"
                autocomplete="new-password" minlength="8" required>
            <label for="confirmPasswordSetting">Confirm new password</label>
            <input id="confirmPasswordSetting" type="password"
                autocomplete="new-password" minlength="8" required>
            <button type="submit">CHANGE PASSWORD</button>
        </form>
    `);

    document.getElementById("changePasswordForm")
        ?.addEventListener("submit", async function(event) {

            event.preventDefault();

            const currentPassword =
                document.getElementById("currentPassword").value;
            const newPassword =
                document.getElementById("newPasswordSetting").value;
            const confirmPassword =
                document.getElementById("confirmPasswordSetting").value;

            if (newPassword !== confirmPassword) {
                settingsModalFeedback.textContent = "Passwords do not match.";
                return;
            }

            try {

                settingsModalFeedback.textContent = "Changing password...";

                const data = await apiRequest(
                    "/change-password",
                    { currentPassword, newPassword }
                );

                this.reset();
                settingsModalFeedback.textContent =
                    data.message || "Password changed successfully.";

            } catch (error) {
                settingsModalFeedback.textContent = error.message;
            }

        });

});

document.getElementById("helpSettings")?.addEventListener("click", function() {

    openSettingsModal("Help and Support", `
        <form id="supportForm" class="settings-form">
            <label for="supportCategory">Category</label>
            <select id="supportCategory">
                <option>Account problem</option>
                <option>Login problem</option>
                <option>Messaging problem</option>
                <option>Report abuse</option>
                <option>Other</option>
            </select>
            <label for="supportMessage">What happened?</label>
            <textarea id="supportMessage" minlength="10" required
                placeholder="Describe the problem"></textarea>
            <button type="submit">SEND SUPPORT REQUEST</button>
        </form>
    `);

    document.getElementById("supportForm")
        ?.addEventListener("submit", function(event) {

            event.preventDefault();

            const category =
                document.getElementById("supportCategory").value;
            const message =
                document.getElementById("supportMessage").value.trim();

            if (message.length < 10) {
                settingsModalFeedback.textContent =
                    "Please describe the problem in at least 10 characters.";
                return;
            }

            localStorage.setItem(
                "cmworld_support_request",
                JSON.stringify({
                    category,
                    message,
                    createdAt: new Date().toISOString()
                })
            );

            this.reset();
            settingsModalFeedback.textContent =
                "Support request saved on this device.";

        });

});

document.getElementById("closeSettingsModal")
    ?.addEventListener("click", closeSettingsModal);

settingsModal?.addEventListener("click", function(event) {
    if (event.target === settingsModal) closeSettingsModal();
});

const globalSearch = document.querySelector(".search-box");

globalSearch?.addEventListener("input", function() {

    const query = this.value.trim().toLowerCase();

    if (!query) return;

    document.querySelectorAll(".left-sidebar .menu-btn").forEach(button => {
        button.classList.toggle(
            "hidden",
            !button.textContent.toLowerCase().includes(query)
        );
    });

});

globalSearch?.addEventListener("search", function() {

    if (!this.value) {
        document.querySelectorAll(".left-sidebar .menu-btn")
            .forEach(button => button.classList.remove("hidden"));
    }

});


// ========================================
// FORGOT PASSWORD
// ========================================

document.getElementById("forgotForm").onsubmit = async function(event) {

    event.preventDefault();

    const method = document.getElementById("recoveryMethod").value;
    const identifier = document.getElementById("recoveryIdentifier").value.trim();

    if (!identifier) {
        showMessage("Enter your registered email or phone.");
        return;
    }

    const button = this.querySelector('[type="submit"]');
    button.disabled = true;

    try {

        showMessage("Sending verification code...");

        await apiRequest("/forgot-password/request", {
            method,
            identifier
        });

        sessionStorage.setItem("cmworld_reset_identifier", identifier);

        showPage("verify");
        showMessage("Enter the six-digit code sent to you.");

    } catch (error) {

        showMessage(error.message);

    } finally {

        button.disabled = false;

    }

};


// ========================================
// VERIFY CODE
// ========================================

document.getElementById("verifyForm").onsubmit = function(event) {

    event.preventDefault();

    const code = document.getElementById("verificationCode").value.trim();

    if (!/^\d{6}$/.test(code)) {
        showMessage("Enter the six-digit verification code.");
        return;
    }

    sessionStorage.setItem("cmworld_reset_code", code);
    showPage("reset");
    showMessage("Now choose a new password.");

};


// ========================================
// RESET PASSWORD
// ========================================

document.getElementById("resetForm").onsubmit = async function(event) {

    event.preventDefault();

    const password = document.getElementById("newPassword").value;

    const confirmPassword = document.getElementById("confirmNewPassword").value;

    if (password.length < 8) {
        showMessage("Password must contain at least 8 characters.");
        return;
    }

    if (password !== confirmPassword) {
        showMessage("Passwords do not match.");
        return;
    }

    const identifier = sessionStorage.getItem("cmworld_reset_identifier");
    const code = sessionStorage.getItem("cmworld_reset_code");

    if (!identifier || !code) {
        showMessage("Request a new reset code first.");
        showPage("forgot");
        return;
    }

    const button = this.querySelector('[type="submit"]');
    button.disabled = true;

    try {

        showMessage("Updating password...");

        const data = await apiRequest("/forgot-password/reset", {
            identifier,
            code,
            newPassword: password
        });

        sessionStorage.removeItem("cmworld_reset_identifier");
        sessionStorage.removeItem("cmworld_reset_code");

        this.reset();
        showPage("login");
        showMessage(data.message || "Password updated successfully.");

    } catch (error) {

        showMessage(error.message);

    } finally {

        button.disabled = false;

    }

};


// ========================================
// CREATE POSTS
// ========================================

const storyCreator = document.getElementById("storyCreator");
const storyText = document.getElementById("storyText");
const storyFeedback = document.getElementById("storyFeedback");
const storyPhotoInput = document.getElementById("storyPhotoInput");
const storyVideoInput = document.getElementById("storyVideoInput");
let storyLocation = "";

function openStoryCreator() {

    if (!storyCreator) return;

    storyCreator.classList.remove("hidden");
    storyText?.focus();

}

function closeStoryCreator() {

    if (!storyCreator) return;

    storyCreator.classList.add("hidden");

}

document.getElementById("openStoryCreator")?.addEventListener("click", openStoryCreator);
const storyViewer =
    document.getElementById("storyViewer");
const storyViewerName =
    document.getElementById("storyViewerName");
const storyViewerAvatar =
    document.getElementById("storyViewerAvatar");
const storyViewerContent =
    document.getElementById("storyViewerContent");

function openStoryViewer(name, text, mediaUrl) {
    if (!storyViewer) return;

    storyViewerName.textContent = name;
    storyViewerAvatar.textContent =
        name.charAt(0).toUpperCase();
    storyViewerContent.replaceChildren();

    if (mediaUrl) {
        const isVideo =
            /\.(mp4|webm|mov|m4v)$/i.test(mediaUrl);
        const media = document.createElement(
            isVideo ? "video" : "img"
        );
        media.src =
            mediaUrl.startsWith("http")
                ? mediaUrl
                : SERVER_ORIGIN + mediaUrl;
        if (isVideo) {
            media.autoplay = true;
            media.loop = true;
            media.muted = true;
        }
        storyViewerContent.appendChild(media);
    } else {
        const textElement =
            document.createElement("span");
        textElement.textContent = text || "CM WORLD Story";
        storyViewerContent.appendChild(textElement);
    }

    storyViewer.classList.remove("hidden");
}

function closeStoryViewer() {
    storyViewer?.classList.add("hidden");
    const video =
        storyViewerContent?.querySelector("video");
    if (video) video.pause();
}

document.getElementById("closeStoryViewer")
    ?.addEventListener("click", closeStoryViewer);

storyViewer?.addEventListener("click", function(event) {
    if (event.target === storyViewer) closeStoryViewer();
});

document.getElementById("storyReply")?.addEventListener("click", function() {
    const reply = window.prompt("Reply to this story:");
    if (reply) showMessage("Story reply sent.");
});

document.getElementById("storyShare")?.addEventListener("click", async function() {
    if (navigator.share) {
        await navigator.share({
            title: "CM WORLD Story",
            text: "View this story on CM WORLD",
            url: window.location.href
        }).catch(() => {});
    }
});

function bindStoryCards() {
    document.querySelectorAll(".stories-card .story:not(.create-story)")
        .forEach(storyCard => {
            if (storyCard.dataset.storyBound === "true") return;
            storyCard.dataset.storyBound = "true";
            storyCard.setAttribute("role", "button");
            storyCard.setAttribute("tabindex", "0");

            const name =
                storyCard.querySelector("strong")?.textContent ||
                "CM WORLD";
            const mediaUrl =
                storyCard.dataset.storyMediaUrl || "";

            function openCard() {
                openStoryViewer(name, name + " story", mediaUrl);
            }

            storyCard.addEventListener("click", openCard);
            storyCard.addEventListener("keydown", event => {
                if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    openCard();
                }
            });
        });
}

bindStoryCards();
document.getElementById("closeStoryCreator")?.addEventListener("click", closeStoryCreator);

storyCreator?.addEventListener("click", function(event) {
    if (event.target === storyCreator) closeStoryCreator();
});

document.getElementById("storyPhotoButton")?.addEventListener("click", function() {
    storyPhotoInput?.click();
});

document.getElementById("storyVideoButton")?.addEventListener("click", function() {
    storyVideoInput?.click();
});

document.getElementById("storyLocationButton")?.addEventListener("click", function() {

    if (!navigator.geolocation) {
        if (storyFeedback) storyFeedback.textContent = "Location is not supported.";
        return;
    }

    if (storyFeedback) storyFeedback.textContent = "Getting location...";

    navigator.geolocation.getCurrentPosition(
        position => {
            storyLocation =
                position.coords.latitude.toFixed(5) +
                ", " +
                position.coords.longitude.toFixed(5);

            if (storyFeedback) {
                storyFeedback.textContent = "Location attached.";
            }
        },
        () => {
            if (storyFeedback) {
                storyFeedback.textContent = "Could not access your location.";
            }
        }
    );

});

storyPhotoInput?.addEventListener("change", function() {
    if (this.files.length && storyFeedback) {
        storyFeedback.textContent = "Photo selected.";
    }
});

storyVideoInput?.addEventListener("change", function() {
    if (this.files.length && storyFeedback) {
        storyFeedback.textContent = "Video selected.";
    }
});

document.getElementById("publishStory")?.addEventListener("click", function() {

    const text = storyText?.value.trim() || "";
    const hasPhoto = storyPhotoInput?.files?.length > 0;
    const hasVideo = storyVideoInput?.files?.length > 0;

    if (!text && !hasPhoto && !hasVideo) {
        if (storyFeedback) storyFeedback.textContent =
            "Add text, photo or video to publish.";
        return;
    }

    const newStory = document.createElement("article");
    newStory.className = "story";

    const art = document.createElement("div");
    art.className = "story-art story-two";

    if (hasPhoto) {
        const photoUrl =
            URL.createObjectURL(storyPhotoInput.files[0]);
        art.style.backgroundImage =
            `linear-gradient(160deg, transparent, rgba(0,0,0,.75)),` +
            `url("${photoUrl}")`;
        art.style.backgroundSize = "cover";
        art.style.backgroundPosition = "center";
        newStory.dataset.storyMediaUrl = photoUrl;
        newStory.dataset.storyKind = "image";
    }

    const label = document.createElement("strong");
    label.textContent = text || (hasVideo ? "Video story" : "Photo story");

    newStory.append(art, label);

    const storiesCard = document.querySelector(".stories-card");
    const createStoryCard = document.querySelector(".story.create-story");
    storiesCard?.insertBefore(newStory, createStoryCard?.nextElementSibling || null);
    bindStoryCards();

    if (storyText) storyText.value = "";
    storyLocation = "";
    if (storyPhotoInput) storyPhotoInput.value = "";
    if (storyVideoInput) storyVideoInput.value = "";
    closeStoryCreator();

});

const publishPost = document.getElementById("publishPost");

const postText = document.getElementById("postText");

const postsContainer = document.getElementById("postsContainer");

document.getElementById("composerPrompt")?.addEventListener("click", function() {
    postText?.classList.add("open");
    document.getElementById("postToolRow")?.classList.remove("hidden");
    postText?.focus();
});

document.getElementById("quickPhoto")?.addEventListener("click", function() {
    postText?.classList.add("open");
    document.getElementById("postToolRow")?.classList.remove("hidden");
    document.getElementById("postPhotoInput")?.click();
});

if (publishPost && postText && postsContainer) {

    publishPost.addEventListener("click", async function() {

        const content = postText.value.trim();

        let mediaType = null;
        let mediaUrl = null;
        const photoInput = document.getElementById("postPhotoInput");
        const videoInput = document.getElementById("postVideoInput");
        const mediaFile =
            photoInput?.files?.[0] ||
            videoInput?.files?.[0];

        if (!content && !mediaFile) {
            showPostFeedback("Write something or add photo/video.");
            return;
        }

        if (mediaFile?.size > 3 * 1024 * 1024 * 1024) {
            showPostFeedback("Media must be smaller than 3 GB.");
            return;
        }

        publishPost.disabled = true;

        try {
            if (mediaFile) {
                const formData = new FormData();
                formData.append("media", mediaFile);

                const token = sessionStorage.getItem(TOKEN_KEY);
                const response = await fetch(
                    SERVER_ORIGIN + "/api/posts/media/upload",
                    {
                        method: "POST",
                        headers: token
                            ? { Authorization: "Bearer " + token }
                            : {},
                        body: formData
                    }
                );

                const result = await response.json();

                if (!response.ok) {
                    throw new Error(result.message || "Media upload failed.");
                }

                mediaType = result.mediaType;
                mediaUrl = result.mediaUrl;
            }

            await apiRequest(
                "",
                { content, mediaType, mediaUrl },
                "POST",
                SERVER_ORIGIN + "/api/posts"
            );

            postText.value = "";
            postText.classList.remove("open");
            document.getElementById("postToolRow")?.classList.add("hidden");
            if (photoInput) photoInput.value = "";
            if (videoInput) videoInput.value = "";

            showPostFeedback("Your post was published.");
            await loadPosts();

        } catch (error) {
            showPostFeedback(error.message);
        } finally {
            publishPost.disabled = false;
        }
    });

}


// ========================================
// PHOTO AND VIDEO INPUT
// ========================================

const choosePhoto = document.getElementById("choosePhoto");

const chooseVideo = document.getElementById("chooseVideo");

const postPhotoInput = document.getElementById("postPhotoInput");

const postVideoInput = document.getElementById("postVideoInput");

if (choosePhoto && postPhotoInput) {

    choosePhoto.onclick = () => postPhotoInput.click();

}

if (chooseVideo && postVideoInput) {

    chooseVideo.onclick = () => postVideoInput.click();

}

document.getElementById("chooseLocation")?.addEventListener("click", function() {

    if (!navigator.geolocation) {
        showPostFeedback("Location is not supported on this device.");
        return;
    }

    showPostFeedback("Getting your location...");

    navigator.geolocation.getCurrentPosition(
        position => {
            const location =
                position.coords.latitude.toFixed(5) +
                ", " +
                position.coords.longitude.toFixed(5);

            if (postText) {
                postText.value =
                    (postText.value + " 📍 " + location).trim();
                postText.classList.add("open");
            }

            showPostFeedback("Location added to your post.");
        },
        () => {
            showPostFeedback("Could not access location.");
        }
    );

});

postPhotoInput?.addEventListener("change", function() {

    if (this.files.length) {
        postText?.classList.add("open");
        document.getElementById("postToolRow")?.classList.remove("hidden");
        showPostFeedback("Photo selected. Ready to publish.");
    }

});

postVideoInput?.addEventListener("change", function() {

    if (this.files.length) {
        postText?.classList.add("open");
        document.getElementById("postToolRow")?.classList.remove("hidden");
        showPostFeedback("Video selected. Ready to publish.");
    }

});


// ========================================
// SHORT VIDEO UPLOAD
// ========================================

const uploadShortButton = document.getElementById("uploadShortButton");
const shortVideoInput = document.getElementById("shortVideoInput");
const shortVideoFeedback = document.getElementById("shortVideoFeedback");
const shortsFeed = document.getElementById("shortsFeed");

uploadShortButton?.addEventListener("click", function() {
    shortVideoInput?.click();
});

shortVideoInput?.addEventListener("change", async function() {

    const file = this.files[0];

    if (!file) return;

    if (!file.type.startsWith("video/")) {
        shortVideoFeedback.textContent = "Please select a video file.";
        return;
    }

    if (file.size > 3 * 1024 * 1024 * 1024) {
        shortVideoFeedback.textContent =
            "Video must be smaller than 3 GB.";
        return;
    }

    const formData = new FormData();
    formData.append("video", file);
    formData.append("caption", "Shared on CM WORLD");

    const token = sessionStorage.getItem(TOKEN_KEY);
    shortVideoFeedback.textContent = "Uploading video...";

    try {

        const response = await fetch(
            MESSAGE_API + "/video/upload",
            {
                method: "POST",
                headers: token
                    ? { Authorization: "Bearer " + token }
                    : {},
                body: formData
            }
        );
        const responseText = await response.text();
        let data = {};

        try {
            data = responseText ? JSON.parse(responseText) : {};
        } catch {
            throw new Error("Server returned an invalid video upload response.");
        }

        if (!response.ok) {
            throw new Error(data.message || "Video upload failed.");
        }

        if (shortsFeed) {
            const empty = shortsFeed.querySelector(".people-empty");
            if (empty) empty.remove();

            const card = document.createElement("article");
            card.className = "short-video-card";

            const video = document.createElement("video");
            video.src =
                data.url?.startsWith("http")
                    ? data.url
                    : SERVER_ORIGIN + data.url;
            video.controls = true;
            video.playsInline = true;
            video.preload = "metadata";

            card.appendChild(video);

            const rail = document.createElement("div");
            rail.className = "reel-action-rail";

            const like = document.createElement("button");
            like.type = "button";
            like.innerHTML = "<span>▰</span><strong>0</strong>";

            const comments = document.createElement("button");
            comments.type = "button";
            comments.innerHTML = "<span>◯</span><strong>0</strong>";

            const share = document.createElement("button");
            share.type = "button";
            share.innerHTML = "<span>➤</span><strong>Share</strong>";

            rail.append(like, comments, share);

            const caption = document.createElement("div");
            caption.className = "reel-caption";
            caption.innerHTML =
                "<strong>CM WORLD</strong><button type=\"button\">Follow</button>" +
                "<p>Shared from CM WORLD</p>";

            like.addEventListener("click", function() {
                this.classList.toggle("active");
                const count = this.querySelector("strong");
                count.textContent = this.classList.contains("active") ? "1" : "0";
                if (navigator.vibrate) navigator.vibrate(10);
            });

            comments.addEventListener("click", function() {
                shortVideoFeedback.textContent = "Comments will open on this reel.";
            });

            share.addEventListener("click", async function() {
                const shareData = {
                    title: "CM WORLD Reel",
                    text: "Watch this reel on CM WORLD",
                    url: window.location.href
                };

                if (navigator.share) {
                    await navigator.share(shareData).catch(() => {});
                } else {
                    await navigator.clipboard?.writeText(window.location.href).catch(() => {});
                    shortVideoFeedback.textContent = "Reel link copied.";
                }
            });

            caption.querySelector("button").addEventListener("click", function() {
                this.textContent =
                    this.textContent === "Follow" ? "Following" : "Follow";
            });

            card.append(rail, caption);
            shortsFeed.prepend(card);
        }

        shortVideoFeedback.textContent = data.message;
        await loadShorts();
        this.value = "";

    } catch (error) {
        shortVideoFeedback.textContent = error.message;
    }

});


async function loadShorts() {
    if (!shortsFeed) return;

    try {
        const data = await apiRequest(
            "/shorts",
            null,
            "GET",
            MESSAGE_API
        );

        shortsFeed.replaceChildren();

        if (!data.shorts || data.shorts.length === 0) {
            shortsFeed.innerHTML =
                '<p class="people-empty">Upload a short video to start the feed.</p>';
            return;
        }

        data.shorts.forEach(short => {
            const card = document.createElement("article");
            card.className = "short-video-card";
            const isVideo =
                /\.(mp4|webm|mov|m4v)$/i.test(short.video_url);

            if (isVideo) {
                const video = document.createElement("video");
                video.src =
                    short.video_url?.startsWith("http")
                        ? short.video_url
                        : SERVER_ORIGIN + short.video_url;
                video.controls = true;
                video.playsInline = true;
                video.preload = "metadata";
                card.appendChild(video);
            } else {
                const image = document.createElement("img");
                image.src =
                    short.video_url?.startsWith("http")
                        ? short.video_url
                        : SERVER_ORIGIN + short.video_url;
                image.alt =
                    short.caption || "CM WORLD short";
                card.appendChild(image);
            }

            const rail = document.createElement("div");
            rail.className = "reel-action-rail";

            const like = document.createElement("button");
            like.type = "button";
            like.innerHTML = "<span>▰</span><strong>0</strong>";
            like.addEventListener("click", function() {
                this.classList.toggle("active");
                this.querySelector("strong").textContent =
                    this.classList.contains("active") ? "1" : "0";
            });

            const comment = document.createElement("button");
            comment.type = "button";
            comment.innerHTML = "<span>◯</span><strong>0</strong>";
            comment.addEventListener("click", function() {
                shortVideoFeedback.textContent =
                    "Comments will open on this reel.";
            });

            const share = document.createElement("button");
            share.type = "button";
            share.innerHTML = "<span>➤</span><strong>Share</strong>";
            share.addEventListener("click", async function() {
                if (navigator.share) {
                    await navigator.share({
                        title: "CM WORLD Reel",
                        text: short.caption || "Watch this reel",
                        url: window.location.href
                    }).catch(() => {});
                } else {
                    await navigator.clipboard?.writeText(window.location.href);
                    shortVideoFeedback.textContent = "Reel link copied.";
                }
            });

            rail.append(like, comment, share);

            const caption = document.createElement("div");
            caption.className = "reel-caption";
            caption.innerHTML =
                "<strong>" +
                (short.username || "CM WORLD Member") +
                '</strong><button type="button">Follow</button>' +
                "<p>" +
                (short.caption || "Shared on CM WORLD") +
                "</p>";

            caption.querySelector("button").addEventListener("click", function() {
                this.textContent =
                    this.textContent === "Follow"
                        ? "Following"
                        : "Follow";
            });

            card.append(rail, caption);
            shortsFeed.appendChild(card);
        });
    } catch (error) {
        if (shortsFeed) shortsFeed.textContent = error.message;
    }
}


// ========================================
// MARKETPLACE - BACKEND CONNECTED
// ========================================

const marketplaceList = document.getElementById("marketplaceList");
const marketplaceSearch = document.getElementById("marketplaceSearch");

async function loadMarketplace() {
    if (!marketplaceList) return;

    marketplaceList.innerHTML = '<p class="people-empty">Loading marketplace...</p>';

    try {
        const data = await apiRequest(
            "/marketplace",
            null,
            "GET",
            SERVER_ORIGIN + "/api/commerce"
        );

        const items = data.items || [];
        marketplaceList.replaceChildren();

        if (!items.length) {
            marketplaceList.innerHTML =
                '<p class="people-empty">No items in the marketplace yet.</p>';
            return;
        }

        items.forEach(item => {
            const card = document.createElement("article");
            card.className = "person-card marketplace-card";

            const avatar = document.createElement("div");
            avatar.className = "person-avatar";
            avatar.textContent = (item.username || "CM").charAt(0).toUpperCase();

            const copy = document.createElement("div");
            copy.className = "person-copy";

            const title = document.createElement("strong");
            title.textContent = item.title;

            const details = document.createElement("small");
            details.textContent =
                (item.price > 0 ? item.price.toLocaleString() + " • " : "") +
                (item.username || "CM WORLD Member");

            copy.append(title, details);

            if (item.media_url) {
                const media = document.createElement("img");
                media.src =
                    item.media_url.startsWith("http")
                        ? item.media_url
                        : SERVER_ORIGIN + item.media_url;
                media.className = "post-media";
                media.style.width = "100%";
                media.style.height = "200px";
                media.style.objectFit = "cover";
                media.style.borderRadius = "10px";
                media.style.marginBottom = "10px";
                card.insertBefore(media, copy);
            }

            const actions = document.createElement("div");
            actions.className = "person-actions";

            const messageBtn = document.createElement("button");
            messageBtn.type = "button";
            messageBtn.textContent = "Message";
            messageBtn.className = "marketplace-message";
            actions.appendChild(messageBtn);

            card.append(avatar, copy, actions);
            marketplaceList.appendChild(card);
        });
    } catch (error) {
        if (marketplaceList) marketplaceList.textContent = error.message;
    }
}

marketplaceSearch?.addEventListener("input", function() {
    const query = this.value.toLowerCase();
    document.querySelectorAll(".marketplace-card").forEach(card => {
        const text = card.textContent.toLowerCase();
        card.style.display = text.includes(query) ? "" : "none";
    });
});

document.getElementById("openCreateListing")?.addEventListener("click", function() {
    const modal = document.getElementById("createListingModal");
    if (modal) modal.classList.remove("hidden");
});

document.getElementById("closeCreateListing")?.addEventListener("click", function() {
    document.getElementById("createListingModal").classList.add("hidden");
});

document.getElementById("createListingForm")?.addEventListener("submit", async function(event) {
    event.preventDefault();

    const title = document.getElementById("listingTitle").value.trim();
    const price = Number(document.getElementById("listingPrice").value);
    const description = document.getElementById("listingDescription").value.trim();
    const imageFile = document.getElementById("listingImage").files[0];

    if (!title || !Number.isFinite(price) || price < 0) {
        document.getElementById("listingFeedback").textContent = "Enter a valid title and price.";
        return;
    }

    let mediaUrl = null;

    if (imageFile) {
        const formData = new FormData();
        formData.append("media", imageFile);
        const token = sessionStorage.getItem(TOKEN_KEY);

        try {
            const response = await fetch(
                SERVER_ORIGIN + "/api/posts/media/upload",
                {
                    method: "POST",
                    headers: token ? { Authorization: "Bearer " + token } : {},
                    body: formData
                }
            );
            const result = await response.json();
            if (!response.ok) throw new Error(result.message || "Image upload failed.");
            mediaUrl = result.mediaUrl;
        } catch (error) {
            document.getElementById("listingFeedback").textContent = error.message;
            return;
        }
    }

    try {
        const data = await apiRequest(
            "/marketplace",
            { title, price, description, mediaUrl },
            "POST",
            SERVER_ORIGIN + "/api/commerce"
        );

        this.reset();
        document.getElementById("createListingModal").classList.add("hidden");
        loadMarketplace();
        document.getElementById("listingFeedback").textContent = data.message || "Listing published.";
    } catch (error) {
        document.getElementById("listingFeedback").textContent = error.message;
    }
});


// ========================================
// NOTIFICATIONS - BACKEND CONNECTED
// ========================================

async function loadNotifications() {
    const container =
        document.querySelector(".notification-list");
    if (!container) return;

    try {
        const data = await apiRequest(
            "/",
            null,
            "GET",
            SERVER_ORIGIN + "/api/notifications"
        );

        const notifications = data.notifications || [];
        if (!notifications.length) return;

        container.replaceChildren();

        notifications.forEach(notification => {
            const card = document.createElement("article");
            card.className = "card notification-item";
            card.innerHTML =
                "<strong>" +
                notification.title.replace(/[<>]/g, "") +
                "</strong><p>" +
                notification.body.replace(/[<>]/g, "") +
                "</p>";
            container.appendChild(card);
        });
    } catch {
        // Keep the existing notification cards as fallback.
    }
}


// ========================================
// GROUPS - BACKEND CONNECTED
// ========================================

async function loadGroups() {
    const groupsList = document.getElementById("groupsList");
    if (!groupsList) return;

    try {
        const data = await apiRequest(
            "/groups",
            null,
            "GET",
            SERVER_ORIGIN + "/api/messages"
        );

        const groups = data.groups || [];
        groupsList.replaceChildren();

        groups.forEach(group => {
            const card = document.createElement("article");
            card.className = "group-card";

            const avatar = document.createElement("span");
            avatar.className = "group-avatar";
            avatar.textContent = group.name.charAt(0).toUpperCase();

            const copy = document.createElement("div");
            copy.className = "group-card-copy";

            const name = document.createElement("strong");
            name.textContent = group.name;

            const desc = document.createElement("small");
            desc.textContent = group.description || "Community group";

            copy.append(name, desc);

            const menu = document.createElement("button");
            menu.type = "button";
            menu.className = "group-menu";
            menu.textContent = "⋯";
            menu.setAttribute("aria-label", "Group options");

            card.append(avatar, copy, menu);
            groupsList.appendChild(card);
        });
    } catch (error) {
        console.error("Could not load groups:", error.message);
    }
}

document.getElementById("createGroupHeader")?.addEventListener("click", function() {
    const name = window.prompt("Enter group name:");
    if (!name) return;

    const description = window.prompt("Enter group description (optional):") || "";

    apiRequest(
        "/groups",
        { name, description },
        "POST",
        SERVER_ORIGIN + "/api/messages"
    ).then(() => {
        loadGroups();
    }).catch(() => {});
});


// ========================================
// PROFILE - BACKEND CONNECTED
// ========================================

async function loadUserProfile() {
    if (!currentUser) return;

    try {
        const data = await apiRequest(
            "/profile/" + currentUser.id,
            null,
            "GET",
            SERVER_ORIGIN + "/api/auth"
        );

        const user = data.user;
        if (!user) return;

        const profileAvatar = document.getElementById("profileAvatar");
        const profileCover = document.getElementById("profileCover");
        const profileName = document.getElementById("profileName");
        const profileHandle = document.getElementById("profileHandle");
        const displayNameInput = document.getElementById("profileDisplayName");
        const bioInput = document.getElementById("profileBio");
        const sidebarProfileAvatar = document.getElementById("sidebarProfileAvatar");
        const sidebarProfileName = document.getElementById("sidebarProfileName");
        const menuProfileAvatar = document.getElementById("menuProfileAvatar");
        const menuProfileName = document.getElementById("menuProfileName");
        const headerProfileAvatar = document.getElementById("headerProfileAvatar");
        const userWelcome = document.getElementById("userWelcome");

        const displayName = user.username || user.email || user.phone || "CM WORLD Member";

        if (profileAvatar) {
            profileAvatar.src = user.cover_photo || "";
        }
        if (profileCover) {
            profileCover.style.backgroundImage = user.cover_photo
                ? `url("${user.cover_photo}")`
                : "linear-gradient(135deg, #0b5e38, #00b86b)";
        }
        if (profileName) profileName.textContent = displayName;
        if (profileHandle) profileHandle.textContent = "@" + displayName.toLowerCase().replace(/[^a-z0-9]/g, "");
        if (sidebarProfileAvatar) sidebarProfileAvatar.src = user.cover_photo || "";
        if (sidebarProfileName) sidebarProfileName.textContent = displayName;
        if (menuProfileAvatar) menuProfileAvatar.src = user.cover_photo || "";
        if (menuProfileName) menuProfileName.textContent = displayName;
        if (headerProfileAvatar) headerProfileAvatar.src = user.cover_photo || "";
        if (userWelcome) userWelcome.textContent = displayName;
        if (displayNameInput) displayNameInput.value = displayName;
        if (bioInput) bioInput.value = user.bio || "";

        // Save to localStorage for profile rendering consistency
        let profile = {};
        try { profile = JSON.parse(localStorage.getItem(PROFILE_KEY)) || {}; } catch {}
        profile.displayName = displayName;
        profile.bio = user.bio || "";
        profile.avatar = user.cover_photo || "";
        localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));

    } catch (error) {
        console.error("Could not load user profile:", error.message);
    }
}

document.getElementById("profileForm")?.addEventListener("submit", async function(event) {
    event.preventDefault();

    const displayName = document.getElementById("profileDisplayName").value.trim();
    const bio = document.getElementById("profileBio").value.trim();

    try {
        const data = await apiRequest(
            "/profile",
            { bio: bio },
            "PUT",
            SERVER_ORIGIN + "/api/auth"
        );

        this.classList.add("hidden");
        loadProfile();
        loadUserProfile();
        updateWelcome();

        const feedback = document.getElementById("settingsModalFeedback");
        if (feedback) feedback.textContent = data.message || "Profile updated.";
    } catch (error) {
        const feedback = document.getElementById("settingsModalFeedback");
        if (feedback) feedback.textContent = error.message;
    }
});


// ========================================
// SHORT VIDEO - ENHANCED WITH INTERACTIONS
// ========================================

const COMMENT_API_BASE = SERVER_ORIGIN + "/api/interactions";

// (loadShorts already defined above - reel like/comment buttons kept as local UI)

// ========================================
// MESSAGING - LOAD CONTACTS
// ========================================

const usersList = document.getElementById("usersList");

const searchUsers = document.getElementById("searchUsers");

const messagesContainer = document.getElementById("messagesContainer");

const messageForm = document.getElementById("messageForm");

const messageInput = document.getElementById("messageInput");

const sendMessageButton = document.getElementById("sendMessage");

const chatUsername = document.getElementById("chatUsername");


async function loadUsers() {

    if (!usersList) return;

    usersList.textContent = "Loading contacts...";

    try {

        const data = await apiRequest(
            "/users",
            null,
            "GET",
            MESSAGE_API
        );

        const users = data.users || data;

        if (!Array.isArray(users)) {
            throw new Error("Invalid contacts response from server.");
        }

        usersList.replaceChildren();

        users.forEach(user => {

            const button = document.createElement("button");
            button.type = "button";
            button.className = "user-item";
            button.dataset.userId = user.id;

            const avatar = document.createElement("span");
            avatar.className = "user-avatar";

            const displayName =
                user.username ||
                user.email ||
                user.phone ||
                "CM WORLD Member";

            avatar.textContent =
                displayName.charAt(0).toUpperCase();

            const copy = document.createElement("div");
            copy.className = "user-copy";

            const name = document.createElement("h4");
            name.textContent = displayName;

            const details = document.createElement("p");
            details.textContent =
                user.phone || user.email || "CM WORLD User";

            copy.append(name, details);

            const time = document.createElement("span");
            time.className = "user-time";
            time.textContent = "Now";

            button.append(avatar, copy, time);

            button.addEventListener("click", () => {
                openConversation(user);
            });

            usersList.appendChild(button);

        });

        if (users.length === 0) {
            usersList.textContent = "No contacts found yet.";
        }

    } catch (error) {

        usersList.textContent = error.message;

    }

}


// ========================================
// PEOPLE AND FRIENDS
// ========================================

const peopleSearch = document.getElementById("peopleSearch");
const peopleResults = document.getElementById("peopleResults");
const friendRequests = document.getElementById("friendRequests");
const friendsList = document.getElementById("friendsList");
let peopleSearchTimer = null;

function personName(user) {
    return user.username || user.email || user.phone || "CM WORLD Member";
}

function makePersonCard(user, addRequestButton = true) {

    const card = document.createElement("article");
    card.className = "person-card";

    const avatar = document.createElement("div");
    avatar.className = "person-avatar";
    avatar.textContent = personName(user).charAt(0).toUpperCase();

    const copy = document.createElement("div");
    copy.className = "person-copy";

    const name = document.createElement("strong");
    name.textContent = personName(user);

    const details = document.createElement("small");
    details.textContent = user.phone || user.email || "CM WORLD user";

    copy.append(name, details);
    card.append(avatar, copy);

    if (addRequestButton) {
        const button = document.createElement("button");
        button.type = "button";

        if (user.request_status === "pending") {
            button.textContent = "Requested";
            button.disabled = true;
        } else if (user.request_status === "accepted") {
            button.textContent = "Friends";
            button.disabled = true;
        } else {
            button.textContent = "Add friend";
            button.addEventListener("click", async function() {
                button.disabled = true;
                try {
                    const data = await apiRequest(
                        "/friends/request",
                        { receiverId: user.id },
                        "POST",
                        MESSAGE_API
                    );
                    button.textContent = "Requested";
                } catch (error) {
                    button.disabled = false;
                    showMessage(error.message);
                }
            });
        }

        card.appendChild(button);
    }

    return card;

}

async function searchPeople(query) {

    if (!peopleResults) return;

    const value = query.trim();

    if (!value) {
        peopleResults.innerHTML =
            '<p class="people-empty">Search for a username or phone number.</p>';
        return;
    }

    peopleResults.textContent = "Searching...";

    try {

        const data = await apiRequest(
            "/people/search?q=" + encodeURIComponent(value),
            null,
            "GET",
            MESSAGE_API
        );

        peopleResults.replaceChildren();

        if (!data.users.length) {
            peopleResults.innerHTML =
                '<p class="people-empty">No user found.</p>';
            return;
        }

        data.users.forEach(user => {
            peopleResults.appendChild(makePersonCard(user));
        });

    } catch (error) {
        peopleResults.textContent = error.message;
    }

}

if (peopleSearch) {

    peopleSearch.addEventListener("input", function() {

        clearTimeout(peopleSearchTimer);
        const query = this.value;

        peopleSearchTimer = setTimeout(() => {
            searchPeople(query);
        }, 300);

    });

}

async function loadFriends() {

    if (!friendsList || !friendRequests) return;

    try {

        const data = await apiRequest(
            "/friends",
            null,
            "GET",
            MESSAGE_API
        );

        friendsList.replaceChildren();

        if (!data.friends.length) {
            friendsList.innerHTML =
                '<p class="people-empty">No friends yet.</p>';
        } else {
            data.friends.forEach(friend => {
                friendsList.appendChild(makePersonCard(friend, false));
            });
        }

        friendRequests.replaceChildren();

        const friendRequestHeading =
            document.getElementById("friendRequestHeading");
        if (friendRequestHeading) {
            friendRequestHeading.textContent =
                "Friend requests (" + data.requests.length + ")";
        }

        if (!data.requests.length) {
            friendRequests.innerHTML =
                '<p class="people-empty">No friend requests.</p>';
        } else {
            data.requests.forEach(request => {

                const card = document.createElement("article");
                card.className = "friend-request-card";

                const avatar = document.createElement("div");
                avatar.className = "person-avatar";
                avatar.textContent = personName(request).charAt(0).toUpperCase();

                const copy = document.createElement("div");
                copy.className = "person-copy";

                const name = document.createElement("strong");
                name.textContent = personName(request);

                const details = document.createElement("small");
                details.textContent = request.phone || request.email || "CM WORLD user";

                copy.append(name, details);

                const actions = document.createElement("div");
                const accept = document.createElement("button");
                accept.type = "button";
                accept.textContent = "Accept";

                const reject = document.createElement("button");
                reject.type = "button";
                reject.textContent = "Delete";
                reject.className = "reject-friend";

                async function respond(action) {
                    accept.disabled = true;
                    reject.disabled = true;

                    try {
                        await apiRequest(
                            "/friends/respond",
                            { requesterId: request.id, action },
                            "POST",
                            MESSAGE_API
                        );
                        await loadFriends();
                    } catch (error) {
                        accept.disabled = false;
                        reject.disabled = false;
                        showMessage(error.message);
                    }
                }

                accept.addEventListener("click", () => respond("accept"));
                reject.addEventListener("click", () => respond("reject"));

                actions.append(accept, reject);
                card.append(avatar, copy, actions);
                friendRequests.appendChild(card);

            });
        }

    } catch (error) {
        if (friendsList) friendsList.textContent = error.message;
    }

}


document.getElementById("seeAllFriendRequests")?.addEventListener("click", function() {
    document.querySelector(".friend-requests-section")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
});

document.querySelector("#dashboardMessage .mobile-back")
    ?.addEventListener("click", function() {
        document.querySelector(".messaging-container")
            ?.classList.remove("mobile-chat-open");
    });


// ========================================
// SEARCH CONTACTS
// ========================================

if (searchUsers) {

    searchUsers.addEventListener("input", function() {

        const search = this.value.toLowerCase();

        document.querySelectorAll(".user-item").forEach(item => {

            const text = item.textContent.toLowerCase();

            item.classList.toggle("hidden", !text.includes(search));

        });

    });

}

document.getElementById("messageSearchButton")?.addEventListener("click", function() {
    const input = document.getElementById("searchUsers");
    if (input) {
        input.focus();
        input.scrollIntoView({ behavior: "smooth", block: "center" });
    }
});

document.getElementById("messageSettingsButton")?.addEventListener("click", function() {
    showDashboardPanel("dashboardSettings");
});

document.getElementById("newMessageButton")?.addEventListener("click", function() {
    document.getElementById("searchUsers")?.focus();
});

document.getElementById("messageAttach")?.addEventListener("click", function() {
    document.getElementById("messageFileInput")?.click();
});

document.getElementById("messageFileInput")?.addEventListener("change", async function() {
    const file = this.files[0];
    if (!file) return;

    if (file.size > 3 * 1024 * 1024 * 1024) {
        showChatFeedback("Attachment must be smaller than 3 GB.");
        this.value = "";
        return;
    }

    if (!selectedUser) {
        showChatFeedback("Select a contact first.");
        this.value = "";
        return;
    }

    showChatFeedback("Uploading attachment...");

    const formData = new FormData();
    formData.append("attachment", file);
    const token = sessionStorage.getItem(TOKEN_KEY);

    try {
        const response = await fetch(
            MESSAGE_API + "/attachment",
            {
                method: "POST",
                headers: token
                    ? { Authorization: "Bearer " + token }
                    : {},
                body: formData
            }
        );
        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.message || "Attachment upload failed.");
        }

        pendingChatAttachment = data;
        if (messageInput) {
            messageInput.value =
                "[Attached: " + file.name + "]";
            messageInput.focus();
        }
        showChatFeedback("Attachment ready to send.");
    } catch (error) {
        showChatFeedback(error.message);
        this.value = "";
    }
});

document.getElementById("messageEmoji")?.addEventListener("click", function() {
    if (!messageInput || messageInput.disabled) return;
    messageInput.value += " 😊";
    messageInput.focus();
});

let voiceRecorder = null;
let voiceChunks = [];

document.getElementById("voiceRecordButton")?.addEventListener("click", async function() {

    if (voiceRecorder && voiceRecorder.state === "recording") {
        voiceRecorder.stop();
        this.textContent = "🎙";
        return;
    }

    if (!selectedUser) {
        showChatFeedback("Select a contact first.");
        return;
    }

    try {
        const stream = await navigator.mediaDevices.getUserMedia({
            audio: true
        });
        const options =
            typeof MediaRecorder.isTypeSupported === "function" &&
            MediaRecorder.isTypeSupported("audio/webm")
                ? { mimeType: "audio/webm" }
                : undefined;

        voiceRecorder = options
            ? new MediaRecorder(stream, options)
            : new MediaRecorder(stream);
        voiceChunks = [];

        voiceRecorder.ondataavailable = event => {
            if (event.data.size) voiceChunks.push(event.data);
        };

        voiceRecorder.onstop = async () => {
            stream.getTracks().forEach(track => track.stop());

            const blob = new Blob(voiceChunks, {
                type: voiceRecorder.mimeType || "audio/webm"
            });
            const file = new File(
                [blob],
                "voice-message-" + Date.now() + ".webm",
                { type: blob.type }
            );

            const formData = new FormData();
            formData.append("attachment", file);
            const token = sessionStorage.getItem(TOKEN_KEY);

            try {
                const response = await fetch(
                    MESSAGE_API + "/attachment",
                    {
                        method: "POST",
                        headers: token
                            ? { Authorization: "Bearer " + token }
                            : {},
                        body: formData
                    }
                );
                const data = await response.json();

                if (!response.ok) {
                    throw new Error(
                        data.message || "Voice upload failed."
                    );
                }

                await apiRequest(
                    "/send",
                    {
                        receiverId: selectedUser.id,
                        message: "",
                        attachmentUrl: data.attachmentUrl,
                        attachmentType: "audio",
                        attachmentName: file.name
                    },
                    "POST",
                    MESSAGE_API
                );

                showChatFeedback("Voice message sent.");
                await loadConversation();
            } catch (error) {
                showChatFeedback(error.message);
            }
        };

        voiceRecorder.start();
        this.textContent = "⏹";
        showChatFeedback("Recording voice message...");
    } catch {
        showChatFeedback("Microphone permission is required.");
    }
});


// ========================================
// OPEN CONVERSATION
// ========================================

async function openConversation(user) {

    selectedUser = user;

    const displayName =
        user.username ||
        user.email ||
        user.phone ||
        "CM WORLD Member";

    if (chatUsername) {
        chatUsername.textContent = displayName;
    }

    const chatAvatar = document.getElementById("chatAvatar");
    const chatStatus = document.getElementById("chatStatus");

    if (chatAvatar) {
        chatAvatar.textContent = displayName.charAt(0).toUpperCase();
    }

    if (chatStatus) {
        chatStatus.textContent = "Active now";
    }

    if (window.innerWidth <= 700) {
        document.querySelector(".messaging-container")
            ?.classList.add("mobile-chat-open");
    }

    document.querySelectorAll(".user-item").forEach(item => {

        item.classList.toggle(
            "active",
            String(item.dataset.userId) === String(user.id)
        );

    });

    messageInput.disabled = false;

    sendMessageButton.disabled = false;

    await loadConversation();

    await markConversationRead();

    startMessageRefresh();

    messageInput.focus();

}


// ========================================
// LOAD CONVERSATION
// ========================================

async function loadConversation() {

    if (!selectedUser || !messagesContainer) return;

    try {

        const data = await apiRequest(
            "/conversation/" + encodeURIComponent(selectedUser.id),
            null,
            "GET",
            MESSAGE_API
        );

        const messages = data.messages || data;

        if (!Array.isArray(messages)) {
            throw new Error("Invalid messages response from server.");
        }

        messagesContainer.replaceChildren();

        messages.forEach(item => {

            const bubble = document.createElement("div");

            const sentByMe =
                currentUser &&
                String(item.sender_id) === String(currentUser.id);

            bubble.className = sentByMe
                ? "message sent"
                : "message received";

            const content = document.createElement("div");

            content.textContent = item.message;

            if (item.attachment_url) {
                if (item.attachment_type === "image") {
                    const image = document.createElement("img");
                    image.src = resolveMediaUrl(item.attachment_url);
                    image.alt =
                        item.attachment_name || "Shared image";
                    image.className = "chat-media-image";
                    bubble.appendChild(image);
                } else if (item.attachment_type === "video") {
                    const video = document.createElement("video");
                    video.src = resolveMediaUrl(item.attachment_url);
                    video.controls = true;
                    video.className = "chat-media-video";
                    bubble.appendChild(video);
                } else if (item.attachment_type === "audio") {
                    const audio = document.createElement("audio");
                    audio.src = resolveMediaUrl(item.attachment_url);
                    audio.controls = true;
                    audio.className = "chat-media-audio";
                    bubble.appendChild(audio);
                } else {
                    const link = document.createElement("a");
                    link.href = resolveMediaUrl(item.attachment_url);
                    link.textContent =
                        item.attachment_name || "Download file";
                    link.target = "_blank";
                    link.className = "chat-file-link";
                    bubble.appendChild(link);
                }
            }

            const time = document.createElement("small");

            time.textContent = item.created_at || "";

            bubble.append(content, time);

            messagesContainer.appendChild(bubble);

        });

        if (messages.length === 0) {

            const empty = document.createElement("p");

            empty.className = "empty-chat";

            empty.textContent = "No messages yet. Start the conversation.";

            messagesContainer.appendChild(empty);

        }

        messagesContainer.scrollTop = messagesContainer.scrollHeight;

    } catch (error) {

        showChatFeedback(error.message);

    }

}


// ========================================
// SEND MESSAGE
// ========================================

if (messageForm) {

    messageForm.addEventListener("submit", async function(event) {

        event.preventDefault();

        if (!selectedUser) {
            showChatFeedback("Select a contact first.");
            return;
        }

        const message = pendingChatAttachment
            ? ""
            : messageInput.value.trim();

        if (!message && !pendingChatAttachment) return;

        sendMessageButton.disabled = true;

        try {

            await apiRequest(
                "/send",
                {
                    receiverId: selectedUser.id,
                    message,
                    attachmentUrl: pendingChatAttachment?.attachmentUrl,
                    attachmentType: pendingChatAttachment?.attachmentType,
                    attachmentName: pendingChatAttachment?.attachmentName
                },
                "POST",
                MESSAGE_API
            );

            messageInput.value = "";
            pendingChatAttachment = null;

            showChatFeedback("");

            await loadConversation();

        } catch (error) {

            showChatFeedback(error.message);

        } finally {

            sendMessageButton.disabled = false;

            messageInput.focus();

        }

    });

}


// ========================================
// MARK MESSAGES AS READ
// ========================================

async function markConversationRead() {

    if (!selectedUser) return;

    try {

        await apiRequest(
            "/read/" + encodeURIComponent(selectedUser.id),
            null,
            "PATCH",
            MESSAGE_API
        );

    } catch (error) {

        console.error("Could not mark messages as read:", error.message);

    }

}


// ========================================
// REFRESH MESSAGES
// ========================================

function startMessageRefresh() {

    stopMessageRefresh();

    messageRefreshTimer = setInterval(async () => {

        if (selectedUser) {

            await loadConversation();

            await markConversationRead();

        }

    }, 5000);

}


function stopMessageRefresh() {

    if (messageRefreshTimer) {

        clearInterval(messageRefreshTimer);

        messageRefreshTimer = null;

    }

}


// ========================================
// LOGOUT
// ========================================

document.getElementById("logout").onclick = function() {

    sessionStorage.removeItem(TOKEN_KEY);

    sessionStorage.removeItem(USER_KEY);

    currentUser = null;

    selectedUser = null;

    stopMessageRefresh();

    messageInput.disabled = true;

    sendMessageButton.disabled = true;

    showPage("login");

    showMessage("You have logged out successfully.");

};


// ========================================
// NEXUS AI - LOCAL OLLAMA
// ========================================

const nexusForm = document.getElementById("nexusForm");
const nexusInput = document.getElementById("nexusInput");
const nexusMessages = document.getElementById("nexusMessages");
const nexusStatus = document.getElementById("nexusStatus");
const nexusSend = document.getElementById("nexusSend");
const nexusClear = document.getElementById("nexusClear");

const nexusHistoryKey = "cmworld_nexus_history";
let nexusHistory = [];

try {
    nexusHistory = JSON.parse(sessionStorage.getItem(nexusHistoryKey)) || [];
} catch {
    nexusHistory = [];
}

function saveNexusHistory() {
    sessionStorage.setItem(
        nexusHistoryKey,
        JSON.stringify(nexusHistory.slice(-12))
    );
}

if (nexusMessages && nexusHistory.length) {
    nexusMessages.innerHTML = "";
    nexusHistory.forEach(item => {
        appendNexusMessage(item.role, item.content);
    });
}

function appendNexusMessage(role, text) {
    if (!nexusMessages) return null;

    const message = document.createElement("article");
    message.className =
        "nexus-message " +
        (role === "user" ? "nexus-user" : "nexus-assistant");

    const label = document.createElement("strong");
    label.textContent = role === "user" ? "You" : "NEXUS AI";

    const content = document.createElement("p");
    content.textContent = text;

    message.append(label, content);
    nexusMessages.appendChild(message);
    nexusMessages.scrollTop = nexusMessages.scrollHeight;

    return content;
}

async function checkNexusHealth() {
    if (!nexusStatus) return;

    try {
        const data = await apiRequest("/health", null, "GET", SERVER_ORIGIN + "/api/nexus");
        nexusStatus.textContent =
            data.status === "ready"
                ? "Online · " + data.model
                : "Offline";
    } catch (error) {
        nexusStatus.textContent = "Offline · Ollama unavailable";
    }
}

nexusForm?.addEventListener("submit", async function(event) {
    event.preventDefault();

    const message = nexusInput?.value.trim();

    if (!message) return;

    appendNexusMessage("user", message);
    nexusHistory.push({ role: "user", content: message });
    nexusInput.value = "";
    nexusInput.style.height = "auto";
    nexusSend.disabled = true;

    const assistantContent = appendNexusMessage(
        "assistant",
        "Thinking..."
    );

    try {
        const data = await apiRequest(
            "/chat",
            {
                message,
                history: nexusHistory.slice(-12, -1)
            },
            "POST",
            SERVER_ORIGIN + "/api/nexus"
        );

        if (assistantContent) {
            assistantContent.textContent =
                data.message || "I could not generate a response.";
        }

        nexusHistory.push({
            role: "assistant",
            content: data.message || ""
        });
        saveNexusHistory();
    } catch (error) {
        if (assistantContent) {
            assistantContent.textContent = error.message;
        }
    } finally {
        nexusSend.disabled = false;
        nexusInput.focus();
    }
});

nexusInput?.addEventListener("input", function() {
    this.style.height = "auto";
    this.style.height =
        Math.min(this.scrollHeight, 140) + "px";
});

nexusInput?.addEventListener("keydown", function(event) {
    if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        nexusForm?.requestSubmit();
    }
});

nexusClear?.addEventListener("click", function() {
    nexusHistory = [];
    sessionStorage.removeItem(nexusHistoryKey);

    if (nexusMessages) {
        nexusMessages.innerHTML =
            '<article class="nexus-message nexus-assistant">' +
            '<strong>NEXUS AI</strong>' +
            '<p>Chat cleared. How can I help?</p></article>';
    }
});

document.querySelector('[data-section="dashboardNexus"]')
    ?.addEventListener("click", checkNexusHealth);


// ========================================
// RESTORE SESSION
// ========================================

function restoreSession() {

    const token = sessionStorage.getItem(TOKEN_KEY);

    const savedUser = sessionStorage.getItem(USER_KEY);

    if (token && savedUser) {

        apiRequest("/verify", null, "GET")
            .then(data => {
                currentUser = data.user || JSON.parse(savedUser);
                sessionStorage.setItem(USER_KEY, JSON.stringify(currentUser));
                updateWelcome();
                loadProfile();
                showPage("dashboard");
                initRealtime();
                loadPosts();
            })
            .catch(() => {
                sessionStorage.removeItem(TOKEN_KEY);
                sessionStorage.removeItem(USER_KEY);
                showPage("login");
            });

        return;

    }

    showPage("signup");

}


// ========================================
// INITIALIZE CM WORLD
// ========================================

applyTheme(localStorage.getItem(THEME_KEY) || "dark");

async function loadNotifications() {
    const container =
        document.querySelector(".notification-list");
    if (!container) return;

    try {
        const data = await apiRequest(
            "/",
            null,
            "GET",
            SERVER_ORIGIN + "/api/notifications"
        );

        const notifications = data.notifications || [];
        if (!notifications.length) return;

        container.replaceChildren();

        notifications.forEach(notification => {
            const card = document.createElement("article");
            card.className = "card notification-item";
            card.innerHTML =
                "<strong>" +
                notification.title.replace(/[<>]/g, "") +
                "</strong><p>" +
                notification.body.replace(/[<>]/g, "") +
                "</p>";
            container.appendChild(card);
        });
    } catch {
        // Keep the existing notification cards as fallback.
    }
}

document.getElementById("notificationButton")
    ?.addEventListener("click", function() {
        if ("Notification" in window &&
            Notification.permission === "default") {
            Notification.requestPermission().catch(() => {});
        }
    });

function addStoredCard(containerId, title, description, icon) {
    const container = document.getElementById(containerId);
    if (!container) return;

    const card = document.createElement("article");
    card.className = "feature-card";
    card.innerHTML =
        '<span class="feature-icon">' + icon + '</span>' +
        '<strong>' + title.replace(/[<>]/g, "") + '</strong>' +
        '<p>' + description.replace(/[<>]/g, "") + '</p>';
    container.prepend(card);
}

function loadStoredItems(key, containerId) {
    const container = document.getElementById(containerId);
    if (!container) return;

    let items = [];
    try {
        items = JSON.parse(localStorage.getItem(key)) || [];
    } catch {
        items = [];
    }

    items.forEach(item => {
        addStoredCard(
            containerId,
            item.title,
            item.description,
            item.icon || "✨"
        );
    });
}

function storeItem(key, item) {
    let items = [];
    try {
        items = JSON.parse(localStorage.getItem(key)) || [];
    } catch {
        items = [];
    }
    items.unshift(item);
    localStorage.setItem(key, JSON.stringify(items.slice(0, 100)));
}

document.getElementById("createPageForm")?.addEventListener("submit", function(event) {
    event.preventDefault();
    const name = document.getElementById("pageName").value.trim();
    if (!name) return;
    storeItem("cmworld_pages", {
        title: name,
        description: "CM WORLD page",
        icon: "📄"
    });
    addStoredCard("pagesContent", name, "CM WORLD page", "📄");
    this.reset();
});

document.getElementById("createEventForm")?.addEventListener("submit", function(event) {
    event.preventDefault();

    const name = document.getElementById("eventName").value.trim();
    const date = document.getElementById("eventDate").value;
    if (!name || !date) return;

    storeItem("cmworld_events", {
        title: name,
        description: "Event date: " + date,
        icon: "📅"
    });
    addStoredCard("eventsContent", name, "Event date: " + date, "📅");
    this.reset();
});

document.getElementById("campaignForm")?.addEventListener("submit", function(event) {
    event.preventDefault();

    const name = document.getElementById("campaignName").value.trim();
    const goal = document.getElementById("campaignGoal").value;
    const budget = document.getElementById("campaignBudget").value;

    if (!name || !budget) return;

    storeItem("cmworld_campaigns", {
        title: name,
        description: goal + " · Budget: " + budget,
        icon: "📢"
    });
    addStoredCard(
        "campaignContent",
        name,
        goal + " · Budget: " + budget,
        "📢"
    );

    apiRequest(
        "/campaigns",
        { name, goal, budget: Number(budget) },
        "POST",
        SERVER_ORIGIN + "/api/commerce"
    ).catch(() => {});

    this.reset();
});

loadStoredItems("cmworld_pages", "pagesContent");
loadStoredItems("cmworld_events", "eventsContent");
loadStoredItems("cmworld_campaigns", "campaignContent");
loadStoredItems("cmworld_saved_posts", "savedContent");

document.querySelectorAll(".friends-page-header .mobile-header-action")
    .forEach(button => {
        button.addEventListener("click", function() {
            const input = document.getElementById("peopleSearch");
            if (input) {
                input.focus();
                input.scrollIntoView({ behavior: "smooth", block: "center" });
            }
        });
    });

document.querySelectorAll(".mobile-tabs button").forEach(button => {
    button.addEventListener("click", function() {
        const tabs = this.closest(".mobile-tabs");
        tabs?.querySelectorAll("button").forEach(tab => {
            tab.classList.remove("active");
        });
        this.classList.add("active");

        if (!this.dataset.groupTab) return;

        const tab = this.dataset.groupTab;
        const groupsList = document.getElementById("groupsList");
        const toolbar = document.querySelector(".groups-toolbar");
        const createRow = document.querySelector(".create-group-row");
        const tabContent = document.getElementById("groupTabContent");

        const showGroups = tab === "your";
        groupsList?.classList.toggle("hidden", !showGroups);
        toolbar?.classList.toggle("hidden", !showGroups);
        createRow?.classList.toggle("hidden", !showGroups);

        tabContent?.classList.toggle("hidden", showGroups);

        if (!showGroups && tabContent) {
            const content = {
                posts: ["Recent posts", "Posts from your groups will appear here."],
                discover: ["Discover groups", "Find communities that match your interests."],
                invites: ["Group invites", "No pending group invitations."]
            }[tab];

            tabContent.innerHTML =
                '<div><strong>' + content[0] + '</strong>' +
                '<p>' + content[1] + '</p></div>';
        }
    });
});

async function loadGroups() {
    const list = document.getElementById("groupsList");
    if (!list) return;

    try {
        const data = await apiRequest(
            "/groups",
            null,
            "GET",
            MESSAGE_API
        );

        list.replaceChildren();

        const groups = data.groups || [];

        if (!groups.length) {
            list.innerHTML =
                '<p class="people-empty">Create or join a group to start chatting.</p>';
            return;
        }

        groups.forEach(group => {
            const card = document.createElement("article");
            card.className = "group-card";
            card.dataset.groupId = group.id;
            card.dataset.groupName = group.name;

            card.innerHTML =
                '<span class="group-avatar learn">' +
                group.name.charAt(0).toUpperCase() +
                '</span><div class="group-card-copy"><strong>' +
                group.name +
                '</strong><small><i></i> Open group chat</small></div>' +
                '<button type="button" class="group-menu" aria-label="Group options">⋯</button>';

            card.addEventListener("click", function(event) {
                if (event.target.closest(".group-menu")) return;
                openGroupChat(group);
            });

            list.appendChild(card);
        });
    } catch (error) {
        list.textContent = error.message;
    }
}

async function openGroupChat(group) {
    activeGroupId = group.id;
    realtimeSocket?.emit("group:join", group.id);

    const composer =
        document.getElementById("groupComposer");
    composer?.classList.remove("hidden");

    await loadGroupMessages(group.id);
}

async function loadGroupMessages(groupId) {
    const tabContent =
        document.getElementById("groupTabContent");
    if (!tabContent) return;

    try {
        const data = await apiRequest(
            "/groups/" + encodeURIComponent(groupId) + "/messages",
            null,
            "GET",
            MESSAGE_API
        );

        tabContent.classList.remove("hidden");

        if (!data.messages.length) {
            tabContent.innerHTML =
                '<div><strong>No messages yet</strong><p>Start the group conversation.</p></div>';
            return;
        }

        tabContent.innerHTML = "";
        data.messages.forEach(item => {
            const bubble = document.createElement("article");
            bubble.className = "group-message";

            const sender = document.createElement("strong");
            sender.textContent =
                item.username || "CM WORLD Member";

            const content = document.createElement("p");
            content.textContent = item.message;

            bubble.append(sender);
            if (item.message) bubble.appendChild(content);

            if (item.attachment_url) {
                if (item.attachment_type === "image") {
                    const image = document.createElement("img");
                    image.src = resolveMediaUrl(item.attachment_url);
                    image.alt =
                        item.attachment_name || "Group image";
                    bubble.appendChild(image);
                } else if (item.attachment_type === "video") {
                    const video = document.createElement("video");
                    video.src = resolveMediaUrl(item.attachment_url);
                    video.controls = true;
                    bubble.appendChild(video);
                } else if (item.attachment_type === "audio") {
                    const audio = document.createElement("audio");
                    audio.src = resolveMediaUrl(item.attachment_url);
                    audio.controls = true;
                    bubble.appendChild(audio);
                } else {
                    const link = document.createElement("a");
                    link.href = resolveMediaUrl(item.attachment_url);
                    link.textContent =
                        item.attachment_name || "Download file";
                    link.target = "_blank";
                    bubble.appendChild(link);
                }
            }

            tabContent.appendChild(bubble);
        });
    } catch (error) {
        tabContent.textContent = error.message;
    }
}

document.querySelector(".create-group-row")?.addEventListener("click", function() {
    const name = window.prompt("Enter group name:");
    if (!name || !name.trim()) return;

    apiRequest(
        "/groups",
        { name: name.trim(), description: "" },
        "POST",
        MESSAGE_API
    ).then(() => {
        loadGroups();
    }).catch(error => {
        showMessage(error.message);
    });

    document.getElementById("sendGroupMessage")?.addEventListener("click", async function() {
        if (!activeGroupId) {
            showMessage("Open a group first.");
            return;
        }

        const input =
            document.getElementById("groupMessageInput");
        const message = input?.value.trim() || "";
        const attachmentInput =
            document.getElementById("groupAttachmentInput");
        const file = attachmentInput?.files?.[0];

        if (!message && !file) return;

        let attachment = null;

        try {
            if (file) {
                const formData = new FormData();
                formData.append("attachment", file);
                const token = sessionStorage.getItem(TOKEN_KEY);

                const response = await fetch(
                    MESSAGE_API + "/attachment",
                    {
                        method: "POST",
                        headers: token
                            ? { Authorization: "Bearer " + token }
                            : {},
                        body: formData
                    }
                );
                attachment = await response.json();

                if (!response.ok) {
                    throw new Error(
                        attachment.message ||
                        "Attachment upload failed."
                    );
                }
            }

            await apiRequest(
                "/groups/" +
                    encodeURIComponent(activeGroupId) +
                    "/messages",
                {
                    message,
                    attachmentUrl: attachment?.attachmentUrl,
                    attachmentType: attachment?.attachmentType,
                    attachmentName: attachment?.attachmentName
                },
                "POST",
                MESSAGE_API
            );

            if (input) input.value = "";
            if (attachmentInput) attachmentInput.value = "";

            realtimeSocket?.emit("group:message", {
                groupId: activeGroupId
            });

            await loadGroupMessages(activeGroupId);
        } catch (error) {
            showMessage(error.message);
        }
    });

    document.getElementById("groupAttachmentButton")
        ?.addEventListener("click", function() {
            document.getElementById("groupAttachmentInput")?.click();
        });
});

async function startGroupCall(callType) {
    if (!activeGroupId) {
        showMessage("Open a group first.");
        return;
    }

    try {
        localCallStream = await navigator.mediaDevices.getUserMedia({
            audio: true,
            video: callType === "video"
        });

        const localVideo =
            document.getElementById("callLocalVideo");
        if (localVideo) {
            localVideo.srcObject = localCallStream;
            localVideo.classList.toggle(
                "hidden",
                callType !== "video"
            );
        }

        realtimeSocket?.emit("call:offer", {
            isGroup: true,
            groupId: activeGroupId,
            callType,
            offer: null
        });

        openCallOverlay(
            "CM WORLD Group",
            callType,
            false
        );
    } catch {
        showMessage("Microphone/camera permission is required.");
    }
}

document.getElementById("groupAudioCall")
    ?.addEventListener("click", function() {
        startGroupCall("audio");
    });

document.getElementById("groupVideoCall")
    ?.addEventListener("click", function() {
        startGroupCall("video");
    });

const searchGroupsHeader =
    document.getElementById("searchGroupsHeader");
const groupSearchWrap =
    document.getElementById("groupSearchWrap");
const groupSearch =
    document.getElementById("groupSearch");

searchGroupsHeader?.addEventListener("click", function() {
    groupSearchWrap?.classList.toggle("hidden");

    if (!groupSearchWrap?.classList.contains("hidden")) {
        groupSearch?.focus();
    }
});

groupSearch?.addEventListener("input", function() {
    const query = this.value.trim().toLowerCase();

    document.querySelectorAll("#groupsList .group-card").forEach(card => {
        card.classList.toggle(
            "hidden",
            !card.dataset.groupName.toLowerCase().includes(query)
        );
    });
});

document.getElementById("createGroupHeader")
    ?.addEventListener("click", function() {
        document.querySelector(".create-group-row")?.click();
    });

document.getElementById("sortGroups")?.addEventListener("click", function() {
    const list = document.getElementById("groupsList");
    if (!list) return;

    const cards = Array.from(list.querySelectorAll(".group-card"));
    cards.reverse().forEach(card => list.appendChild(card));
    this.innerHTML = "Sorted <span>⌄</span>";
});

document.addEventListener("click", function(event) {

    const menu = event.target.closest(".group-menu");

    if (!menu) return;

    const card = menu.closest(".group-card");
    const name = card?.dataset.groupName || "group";
    const action = window.prompt(
        `Group: ${name}\nType "leave" to leave or "mute" to mute notifications.`
    );

    if (!action) return;

    if (action.toLowerCase() === "leave") {
        card?.remove();
    } else if (action.toLowerCase() === "mute") {
        menu.classList.toggle("muted");
    }

});

document.querySelectorAll(".mobile-menu-profile, .mobile-menu-profile *")
    .forEach(element => {
        element.addEventListener("click", function() {
            showDashboardPanel("dashboardProfile");
        });
    });

const mobileMenuSearch = document.getElementById("mobileMenuSearch");
mobileMenuSearch?.addEventListener("click", function() {
    const query = window.prompt("Search CM WORLD menu:");
    if (!query) return;

    const normalized = query.trim().toLowerCase();
    document.querySelectorAll(".mobile-menu-grid button").forEach(button => {
        button.classList.toggle(
            "hidden",
            !button.textContent.toLowerCase().includes(normalized)
        );
    });
});


function initRealtime() {
    if (!window.io) return;
    const token = sessionStorage.getItem(TOKEN_KEY);
    if (!token) return;

    realtimeSocket = window.io(SERVER_ORIGIN, {
        auth: { token }
    });

    realtimeSocket.on("message:new", data => {
        if (selectedUser &&
            String(data.senderId) === String(selectedUser.id)) {
            loadConversation();
        }

        if (navigator.vibrate) navigator.vibrate(30);
    });

    realtimeSocket.on("group:message", data => {
        if (String(data.groupId) === String(activeGroupId)) {
            loadGroupMessages(activeGroupId);
        }
    });

    realtimeSocket.on("call:incoming", data => {
        incomingCall = data;
        openCallOverlay(
            data.callerId,
            data.callType,
            true
        );
    });

    realtimeSocket.on("call:answered", async data => {
        if (!peerConnection || !data.answer) return;
        await peerConnection.setRemoteDescription(
            new RTCSessionDescription(data.answer)
        );
    });

    realtimeSocket.on("call:ice", async data => {
        if (!peerConnection || !data.candidate) return;
        await peerConnection.addIceCandidate(
            new RTCIceCandidate(data.candidate)
        );
    });

    realtimeSocket.on("call:ended", () => {
        endCall(false);
    });
}

function createPeerConnection() {
    peerConnection = new RTCPeerConnection({
        iceServers: [
            { urls: "stun:stun.l.google.com:19302" },
            { urls: "stun:stun1.l.google.com:19302" }
        ]
    });

    peerConnection.onicecandidate = event => {
        if (!event.candidate) return;

        if (incomingCall?.callerId) {
            realtimeSocket?.emit("call:ice", {
                receiverId: incomingCall.callerId,
                candidate: event.candidate
            });
        } else if (selectedUser) {
            realtimeSocket?.emit("call:ice", {
                receiverId: selectedUser.id,
                candidate: event.candidate
            });
        }
    };

    peerConnection.ontrack = event => {
        const remoteVideo =
            document.getElementById("callRemoteVideo");
        if (remoteVideo) {
            remoteVideo.srcObject = event.streams[0];
        }
    };
}

async function startMediaCall(callType) {
    if (!selectedUser) {
        showChatFeedback("Select a contact first.");
        return;
    }

    try {
        localCallStream = await navigator.mediaDevices.getUserMedia({
            audio: true,
            video: callType === "video"
        });

        const localVideo =
            document.getElementById("callLocalVideo");

        if (localVideo) {
            localVideo.srcObject = localCallStream;
            localVideo.classList.toggle(
                "hidden",
                callType !== "video"
            );
        }

        createPeerConnection();

        localCallStream.getTracks().forEach(track => {
            peerConnection.addTrack(track, localCallStream);
        });

        const offer = await peerConnection.createOffer();
        await peerConnection.setLocalDescription(offer);

        realtimeSocket?.emit("call:offer", {
            receiverId: selectedUser.id,
            callType,
            offer
        });

        openCallOverlay(selectedUser.id, callType, false);
    } catch (error) {
        showChatFeedback(
            "Microphone/camera permission is required."
        );
    }
}

function openCallOverlay(nameOrId, callType, incoming) {
    const overlay =
        document.getElementById("callOverlay");
    const title =
        document.getElementById("callTitle");
    const status =
        document.getElementById("callStatus");
    const accept =
        document.getElementById("callAccept");
    const remoteVideo =
        document.getElementById("callRemoteVideo");
    const localVideo =
        document.getElementById("callLocalVideo");

    if (!overlay) return;

    overlay.classList.remove("hidden");
    title.textContent =
        incoming
            ? "Incoming " + callType + " call"
            : "Calling...";
    status.textContent =
        incoming ? "Waiting for answer" : "Connecting";
    accept?.classList.toggle("hidden", !incoming);
    remoteVideo?.classList.toggle("hidden", callType !== "video");
    localVideo?.classList.toggle("hidden", callType !== "video");
}

async function acceptIncomingCall() {
    if (!incomingCall) return;

    try {
        localCallStream = await navigator.mediaDevices.getUserMedia({
            audio: true,
            video: incomingCall.callType === "video"
        });

        const localVideo =
            document.getElementById("callLocalVideo");

        if (localVideo) {
            localVideo.srcObject = localCallStream;
            localVideo.classList.toggle(
                "hidden",
                incomingCall.callType !== "video"
            );
        }

        createPeerConnection();

        localCallStream.getTracks().forEach(track => {
            peerConnection.addTrack(track, localCallStream);
        });

        await peerConnection.setRemoteDescription(
            new RTCSessionDescription(incomingCall.offer)
        );

        const answer = await peerConnection.createAnswer();
        await peerConnection.setLocalDescription(answer);

        realtimeSocket?.emit("call:answer", {
            callerId: incomingCall.callerId,
            answer
        });

        document.getElementById("callStatus").textContent =
            "Connected";
        document.getElementById("callAccept")?.classList.add("hidden");
    } catch {
        endCall(true);
    }
}

function endCall(sendSignal) {
    if (sendSignal) {
        if (incomingCall?.callerId) {
            realtimeSocket?.emit("call:end", {
                receiverId: incomingCall.callerId
            });
        } else if (selectedUser) {
            realtimeSocket?.emit("call:end", {
                receiverId: selectedUser.id
            });
        }
    }

    localCallStream?.getTracks().forEach(track => track.stop());
    peerConnection?.close();
    localCallStream = null;
    peerConnection = null;
    incomingCall = null;

    document.getElementById("callOverlay")?.classList.add("hidden");
}

function updateConnectionStatus() {

    let banner = document.getElementById("connectionBanner");

    if (!banner) {
        banner = document.createElement("div");
        banner.id = "connectionBanner";
        banner.className = "connection-banner";
        document.body.appendChild(banner);
    }

    const online = navigator.onLine;
    banner.textContent =
        online ? "You are back online" : "You are offline";
    banner.classList.toggle("offline", !online);
    banner.classList.toggle("visible", true);

    window.setTimeout(() => {
        banner.classList.remove("visible");
    }, 2500);

}

window.addEventListener("online", updateConnectionStatus);
window.addEventListener("offline", updateConnectionStatus);

document.getElementById("audioCallButton")?.addEventListener("click", function() {
    startMediaCall("audio");
});

document.getElementById("videoCallButton")?.addEventListener("click", function() {
    startMediaCall("video");
});

document.getElementById("callAccept")?.addEventListener("click", acceptIncomingCall);

document.getElementById("callEnd")?.addEventListener("click", function() {
    endCall(true);
});

document.getElementById("callMute")?.addEventListener("click", function() {
    if (!localCallStream) return;

    const audioTracks = localCallStream.getAudioTracks();
    if (!audioTracks.length) return;

    const muted = !audioTracks[0].enabled;
    audioTracks.forEach(track => {
        track.enabled = muted;
    });
    this.textContent = muted ? "🎙" : "🔇";
});

restoreSession();
