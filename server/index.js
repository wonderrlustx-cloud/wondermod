import express from "express";
import path from "path";
import crypto from "crypto";
import { fileURLToPath } from "url";
import { initializeApp, cert, getApps } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore, FieldValue } from "firebase-admin/firestore";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.use(express.json({ limit: "1mb" }));

function initFirebase() {
  if (getApps().length) return;
  if (!process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
    throw new Error("Missing FIREBASE_SERVICE_ACCOUNT_JSON environment variable");
  }
  const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
  initializeApp({ credential: cert(serviceAccount) });
}
initFirebase();
const adminAuth = getAuth();
const db = getFirestore();

const hashCode = value => crypto.createHash("sha256").update(String(value)).digest("hex");
const clean = value => String(value || "").trim();
const makeCode = () => crypto.randomBytes(5).toString("hex").toUpperCase();

async function createOrGetAuthUser(uid, displayName) {
  try { return await adminAuth.getUser(uid); }
  catch {
    return await adminAuth.createUser({ uid, displayName, disabled: false });
  }
}

app.post("/api/login", async (req, res) => {
  try {
    const accessCode = clean(req.body.accessCode);
    const name = clean(req.body.name).slice(0, 50);
    if (!accessCode) return res.status(400).json({ error: "Enter your access code." });

    let userDoc;
    let uid;
    let isAdmin = false;

    if (process.env.ADMIN_ACCESS_CODE && accessCode === process.env.ADMIN_ACCESS_CODE) {
      isAdmin = true;
      uid = "wondermod-admin";
      await createOrGetAuthUser(uid, name || "Wondermod Administrator");
      userDoc = {
        uid, displayName: name || "Administrator", role: "admin",
        status: "active", email: "", isAdmin: true
      };
      await db.collection("users").doc(uid).set({
        ...userDoc, accessCodeHash: null, updatedAt: FieldValue.serverTimestamp()
      }, { merge: true });
      await adminAuth.setCustomUserClaims(uid, { admin: true });
    } else {
      const snap = await db.collection("users").where("accessCodeHash", "==", hashCode(accessCode)).limit(1).get();
      if (snap.empty) return res.status(401).json({ error: "That access code was not recognised." });
      const docSnap = snap.docs[0];
      userDoc = docSnap.data();
      uid = docSnap.id;
      if (userDoc.status === "terminated" || userDoc.status === "removed") {
        return res.status(403).json({ error: "This account is no longer active. Please contact an administrator." });
      }
      if (userDoc.status !== "active") return res.status(403).json({ error: "This account is currently disabled." });
      await createOrGetAuthUser(uid, userDoc.displayName || name || "Wondermod User");
      await adminAuth.setCustomUserClaims(uid, { admin: false });
    }

    const sessionId = crypto.randomUUID();
    await db.collection("users").doc(uid).set({
      activeSessionId: sessionId,
      lastLoginAt: FieldValue.serverTimestamp(),
      status: "active"
    }, { merge: true });
    const customToken = await adminAuth.createCustomToken(uid, { admin: isAdmin });
    return res.json({
      token: customToken, sessionId, uid, isAdmin,
      displayName: userDoc.displayName || name || "Welcome"
    });
  } catch (error) {
    console.error("Login error:", error);
    return res.status(500).json({ error: "Unable to sign in right now." });
  }
});

async function requireAdmin(req, res, next) {
  try {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    if (!token) return res.status(401).json({ error: "Sign in required." });
    const decoded = await adminAuth.verifyIdToken(token);
    if (decoded.admin !== true || decoded.uid !== "wondermod-admin") {
      return res.status(403).json({ error: "Administrator access required." });
    }
    req.admin = decoded;
    next();
  } catch { return res.status(401).json({ error: "Your session has expired. Sign in again." }); }
}

app.get("/api/admin/users", requireAdmin, async (_req, res) => {
  try {
    const snap = await db.collection("users").get();
    const users = snap.docs.map(d => {
      const { accessCodeHash, activeSessionId, ...safe } = d.data();
      return safe;
    }).filter(u => u.uid !== "wondermod-admin");
    res.json({ users });
  } catch { res.status(500).json({ error: "Could not load users." }); }
});

app.post("/api/admin/users", requireAdmin, async (req, res) => {
  try {
    const displayName = clean(req.body.displayName).slice(0, 50);
    if (!displayName) return res.status(400).json({ error: "Enter a user name." });
    const accessCode = makeCode();
    const uid = crypto.randomUUID();
    await createOrGetAuthUser(uid, displayName);
    await adminAuth.setCustomUserClaims(uid, { admin: false });
    await db.collection("users").doc(uid).set({
      uid, displayName, role: "user", status: "active",
      accessCodeHash: hashCode(accessCode), createdAt: FieldValue.serverTimestamp(),
      activeSessionId: null
    });
    res.json({ user: { uid, displayName, role: "user", status: "active" }, accessCode });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Could not create the user." });
  }
});

app.patch("/api/admin/users/:uid", requireAdmin, async (req, res) => {
  try {
    const status = clean(req.body.status);
    if (!["active", "disabled", "terminated", "removed"].includes(status)) {
      return res.status(400).json({ error: "Invalid account status." });
    }
    const ref = db.collection("users").doc(req.params.uid);
    const snap = await ref.get();
    if (!snap.exists || req.params.uid === "wondermod-admin") return res.status(404).json({ error: "User not found." });
    await ref.set({
      status,
      activeSessionId: null,
      updatedAt: FieldValue.serverTimestamp()
    }, { merge: true });
    if (status === "terminated" || status === "removed") {
      try { await adminAuth.updateUser(req.params.uid, { disabled: true }); } catch {}
    } else {
      try { await adminAuth.updateUser(req.params.uid, { disabled: false }); } catch {}
    }
    res.json({ ok: true });
  } catch { res.status(500).json({ error: "Could not update this user." }); }
});

app.post("/api/logout", async (req, res) => {
  try {
    const header = req.headers.authorization || "";
    const decoded = await adminAuth.verifyIdToken(header.replace(/^Bearer /, ""));
    const sessionId = clean(req.body.sessionId);
    const ref = db.collection("users").doc(decoded.uid);
    const snap = await ref.get();
    if (snap.exists && snap.data().activeSessionId === sessionId) {
      await ref.set({ activeSessionId: null }, { merge: true });
    }
    res.json({ ok: true });
  } catch { res.json({ ok: true }); }
});

const dist = path.resolve(__dirname, "../dist");
app.use(express.static(dist));
app.get("*", (_req, res) => res.sendFile(path.join(dist, "index.html")));
const port = process.env.PORT || 10000;
app.listen(port, () => console.log(`Wondermod listening on ${port}`));