/** Deleting a tape, which only an admin of the site's Discord server may do. */

import type { Express } from "express";
import { accessIdentityDocument, type AccessRequestLike } from "../request/accessIdentity";
import { removeTape } from "../audio/listenLedger";
import ProxyManager from "../jellyfin/proxy/proxyManager";
import { resolveSiteProfileFromHeaders } from "./siteProfile";

export async function isTapeAdmin(
    req: AccessRequestLike & { headers: Record<string, unknown> },
): Promise<boolean> {
    const site = resolveSiteProfileFromHeaders(req.headers);
    if (!site.features.listen || !site.tapeAdminRoleIds.length) return false;
    const refuse = (why: string) => {
        console.log(`No tape delete on this request: ${why}`);
        return false;
    };
    const document = await accessIdentityDocument(req);
    if (!document) return refuse("Access gave no identity document");
    const fields = document.oidc_fields;
    if (!fields || typeof fields !== "object") return refuse("the identity document has no OIDC claims");
    const roles = (fields as Record<string, unknown>)[`roles:${site.discordGuildId}`];
    if (!Array.isArray(roles)) return refuse("the identity document lists no roles for this server");
    return (
        roles.some((role) => site.tapeAdminRoleIds.includes(String(role))) ||
        refuse(`none of ${roles.length} roles is an admin role`)
    );
}

export function registerTapeDelete(app: Express): void {
    app.delete("/listen/ledger/:id", async (req, res) => {
        if (!(await isTapeAdmin(req))) {
            res.status(403).json({ error: "Only an admin can delete a tape" });
            return;
        }
        try {
            const removed = await removeTape(req.params.id);
            if (!removed) {
                res.status(404).json({ error: "That tape has already gone" });
                return;
            }
            // Ends the link and removes the recording with it.
            if (removed.entry.proxyId && !removed.linkShared) ProxyManager.deleteProxy(removed.entry.proxyId);
            console.log(`Tape deleted id=${removed.entry.id}`);
            res.json({ deleted: true });
        } catch (err) {
            console.warn("Tape delete failed:", err);
            res.status(500).json({ error: "The tape could not be deleted" });
        }
    });
}
