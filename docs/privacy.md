# BloomRoom Privacy Policy

::: warning Draft
This is a draft for review. It was written from the program's code and has had no legal review. It is not legal advice.
:::

Effective date: [to be set on approval]

This policy covers the **BloomRoom Discord app** and the BloomRoom website that **IntroVRt Lounge** runs for its members ("the service", "we"). Bloomroom is also open-source software; anyone who runs their own copy is responsible for their own policy.

## What we collect and why

### Signing in through the Discord Activity

Discord asks you to approve two permissions: your identity, and your membership in our server.

| Data | Use | How long |
| --- | --- | --- |
| Discord user ID | To know who is signed in | In memory, up to 6 hours |
| Membership in our Discord server | To admit members only | Checked at sign-in |
| Discord access token | For that check | Used by our server without being saved, then handed back to your Discord app |
| IP address | To limit repeated failed sign-ins | In memory, about a minute |

### Signing in to the website

The website is protected by Cloudflare Access with Discord sign-in. Our sign-in step receives your Discord account profile, including your **user ID, username, display name, avatar reference, email address**, account settings Discord includes with the profile (such as language and verification status), the **list of IDs of the Discord servers you are in**, and your **roles in our server**. It passes these to Cloudflare Access to decide whether you may enter and what you may do. The website itself uses your Discord ID and your roles. Cloudflare keeps a record of sign-ins.

### The shared mix in the Activity

::: info Pending
This section describes a feature still being built.
:::

While you make a mix together, the service holds your Discord ID, your server nickname or display name, whether your role lets you record, the tracks you added, your votes on joins and your searches' rate count. Other people in the room see your name beside your tracks. This stays in memory and is dropped when the room has been empty for 10 minutes, or when the service restarts.

### Tapes

A tape records the tracks in it, when it was made, the name someone gave it, and its link. The history keeps the latest 200 tapes, and everyone with access to the website can see and use them.

::: info Pending
Once tape credits are added, each new tape will also record the display name of the person who made it, shown to everyone who can see the tape.
:::

### Requests for movies, albums or songs

We save your **Discord user ID**, what you asked for and when, so we can tell you when it arrives. A message mentioning you and the title is posted in a channel of our Discord server. These records and messages are **kept until we remove them**.

### Watch Together

When you start a session we save your **Discord user ID** with the title and the session settings, so that you stay its host. The record is **kept after the session ends, until we remove it**. Guests join with a link and give no name or account.

### Links you share

Stream and tape links work for **anyone who has the link**, with no sign-in. They last 24 hours by default and up to 30 days.

### Technical records

- Our program's logs record events and errors. They are written without names, email addresses or Discord IDs, and are removed as the log store fills; there is no fixed period.
- Traffic passes through **Cloudflare**, which processes your IP address and browser details and keeps its own logs for a period set by Cloudflare's plan.

### Kept on your device

The website uses a Cloudflare sign-in cookie, a cookie that identifies you as the host of a Watch Together session (up to 7 days), and your browser's storage for your unfinished mix, volume, and request notices. We use no advertising or analytics trackers.

## Who else receives data

| Recipient | What they receive |
| --- | --- |
| Discord | Sign-in checks and the request messages above |
| Cloudflare | All traffic to the service, and website sign-in details |
| Cloud storage for video (Oracle Cloud) | Your IP address when you play video served from it |
| Google Fonts | Your IP address when you open the website |
| WidgetBot | Your IP address and browser details when the Discord chat panel loads on the website; what you do in that panel is covered by WidgetBot's policy |
| YouTube | Search words and video addresses entered in the YouTube tools, sent from our server |
| MusicBrainz and ListenBrainz | Artist and album identifiers or names, sent from our server |

We may also disclose data where the law requires it. We do not sell data, use it for advertising, or use it to train AI models.

## Deleting or correcting your data

Ask us at **[contact route - to be chosen]**. Tell us your Discord user ID. We answer within 30 days.

We remove by hand:

- your movie, album and song request records, and the request messages mentioning you;
- your ID on Watch Together sessions;
- your name on tapes, and names you typed for tapes;
- your entry in the website's sign-in user list.

Cloudflare's own logs, and our program logs, expire on their own schedule and cannot be edited by entry. Data held only in memory clears itself as described above. Discord's copy of your account is covered by [Discord's Privacy Policy](https://discord.com/privacy).

Depending on where you live, you may also have the right to see your data, object to its use, or complain to your data protection authority.

## Why we are allowed to use it

We use this data to provide the service you ask for, and to keep it secure.

## Where data is held

The service runs on equipment we operate. Cloudflare, Oracle and Discord may process data in other countries.

## Age

The service is for people aged 13 or over, and old enough to use Discord where they live.

## Changes

We will update this page and its date when the policy changes, and announce significant changes in our Discord server.

---

Adapted from the [Basecamp open-source policies](https://github.com/basecamp/policies), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
