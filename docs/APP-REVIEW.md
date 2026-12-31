# Before other people can use it

Until each network approves your app, only you and people you add as testers can connect. This is the networks' rule for every such product. Do it one network at a time.

| Network | Works at once for | Needed for customers |
| --- | --- | --- |
| Facebook | People with a role on your Meta app | Business Verification and App Review for `pages_show_list`, `pages_read_engagement`, `pages_manage_posts` |
| Instagram | Instagram testers added to the app | Business Verification and App Review for `instagram_business_basic`, `instagram_business_content_publish` |
| Threads | Threads testers added to the app | App Review for `threads_basic`, `threads_content_publish` |
| YouTube | Test users on the consent screen; uploads from an unverified project may stay private | Google OAuth verification and the YouTube API compliance audit |
| LinkedIn | Anyone, for personal profiles | Company pages need Community Management API approval and new code |

## For each review

- The app must be live with working `/privacy` and `/terms`. Set `OPERATOR` in `wrangler.jsonc` to the legal name and place of whoever runs the app. Read both pages first and correct anything that does not match your business; have a lawyer check them.
- Record a screen video: sign in → connect → AI makes a draft → approval page → approve → the post on the network.
- Explain each permission in one sentence, for example: "pages_manage_posts publishes the post the user has just approved to the Page they chose."
- Give the reviewer a test login.

## Connector directories

Customers can add the address by hand from day one. To be listed inside Claude or ChatGPT, apply to each company's directory after the networks have approved the app.
