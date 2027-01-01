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
    const fields = (await accessIdentityDocument(req))?.oidc_fields;
    if (!fields || typeof fields !== "object") return false;
    const roles = (fields as Record<string, unknown>)[`roles:${site.discordGuildId}`];
    return Array.isArray(roles) && roles.some((role) => site.tapeAdminRoleIds.includes(String(role)));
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
