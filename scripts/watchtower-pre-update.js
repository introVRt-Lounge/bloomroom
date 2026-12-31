// Watchtower pre-update lifecycle hook (#302). Exit 75 (EX_TEMPFAIL) makes
// Watchtower leave this container alone until its next pass; 0 lets it update.
// https://watchtower.nickfedor.com/latest/advanced-features/lifecycle-hooks/
const port = process.env.WEBSERVER_PORT || 4000;

fetch(`http://127.0.0.1:${port}/busy`, { signal: AbortSignal.timeout(20_000) })
    .then(async (response) => {
        if (response.status !== 503) process.exit(0);
        console.log(`Not updating: ${await response.text()}`);
        process.exit(75);
    })
    // No answer in time means it is working hard; nothing listening means there
    // is nothing to protect.
    .catch((error) => process.exit(error.name === "TimeoutError" ? 75 : 0));
