# Musixmatch Contributor Viewer

See the [full guide](https://bryyce19.github.io/mxm-contribs/guide).

## Install

1. Install [Tampermonkey](https://www.tampermonkey.net/) in the browser you use for the studio. In Chrome, check [Allow User Scripts](https://www.tampermonkey.net/faq.php?ext=iikm&q=Q209) in Tampermonkey’s extension settings.
2. Open the [Contributor Viewer homepage](https://bryyce19.github.io/mxm-contribs/), choose **Install Script**, then **Continue to Install**.
3. In the Tampermonkey tab, review the script and requested access. Select **Install** to finish.
4. Reload a track in [the studio](https://curators.musixmatch.com/) or [the beta studio](https://curators-beta.musixmatch.com/). Look for 👥 **View Contributors** near the bottom right of the track editor.

## Check a track

Select the people button to see the most recent contribution and earlier edits by month. Expand a name with a chevron to check language notes and contact links. The Assistant panel also shows the latest contributor.

Check the [overwrite preferences](https://bryyce19.github.io/mxm-contribs/guide#permissions) for the language you’re editing before sending. Permissions load directly from the shared Google Sheet (anonymous read-only access), including regional matches such as Brazilian Portuguese. If refreshing fails, the viewer uses the last saved copy and marks it as stale. Look for 🔓 Overwrites allowed, 🙋‍🔒 Ask first, ⚠️ **No / Notify** (per the sheet legend, it would be nice to notify them—check notes for stricter requests), 🔒 Don’t overwrite, **No opinion** or 🛠️ Staff discretion. If asked to check first, cancel and contact the contributor. A missing warning doesn’t mean an overwrite is allowed.

## Update or troubleshoot

- On the homepage, choose **Update Script** under **More Options**. Confirm the update in Tampermonkey and reload the studio.
- See the [viewer controls](https://bryyce19.github.io/mxm-contribs/guide#controls), [troubleshooting steps](https://bryyce19.github.io/mxm-contribs/guide#help), and [known bugs](https://bryyce19.github.io/mxm-contribs/bugs).
