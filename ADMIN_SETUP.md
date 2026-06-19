# BeatMyTrip Admin Login

The admin dashboard is available at:

```text
/admin
```

Local URL:

```text
http://127.0.0.1:4173/admin
```

## Default Local Password

```text
BeatMyTrip@2026
```

## Important Before Launch

Set a private password on your hosting platform using this environment variable:

```text
ADMIN_PASSWORD
```

Example:

```bash
ADMIN_PASSWORD="your-strong-private-password" node server.js
```

The dashboard lets you:

- View all quote requests
- See customer name, WhatsApp, email, category, and quote type
- Open uploaded quote files
- Open booking links
- Update lead status: New, Reviewing, Quoted, Closed
