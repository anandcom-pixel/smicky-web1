# Firestore Trigger Email Extension Setup (`leads` Collection)

Scope Builder submissions write directly to the **`leads`** collection in Firebase project `anandovsky-studio` so the **Trigger Email from Firestore** (`firestore-send-email`) extension dispatches email notifications automatically without opening a `mailto:` draft.

## Extension Configuration
- **Extension:** Trigger Email from Firestore (`firebase/firestore-send-email`)
- **Email documents collection:** `leads`
- **SMTP / Transport:** Configure your Gmail / SMTP URI (e.g., Google App Password for `anand.com@gmail.com`)
- **Default FROM address:** `anand.com@gmail.com`

## Document Schema Written by Scope Builder (`leads/{docId}`)

```json
{
  "to": "anand.com@gmail.com",
  "replyTo": "client@example.com",
  "message": {
    "subject": "Scope Builder Lead: Rapid MVP Trial Sprint (7-10 Days) — Client Name",
    "text": "New Scope Builder submission from Anandovsky Studio...",
    "html": "<div>...formatted HTML deliverables table...</div>"
  },
  "clientName": "Client Name",
  "clientEmail": "client@example.com",
  "modules": ["Rapid MVP Trial Sprint"],
  "moduleIds": ["mvp"],
  "estimatedWindow": "7-10 Days",
  "deliverablesSummary": "Rapid MVP Trial Sprint (7-10 Days):\n  - Phase 1...",
  "projectNotes": "Optional project details",
  "source": "Scope Builder",
  "createdAt": "<Firestore serverTimestamp()>"
}
```

When the extension processes a document, it appends a `delivery` status field (`delivery.state`: `SUCCESS` | `ERROR` | `PROCESSING`), which the Admin Studio CMS **Recent Scope Leads** viewer displays automatically when present.

## Recommended Firestore Security Rules

```javascript
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /leads/{leadId} {
      allow create: if request.resource.data.to == "anand.com@gmail.com"
                    && request.resource.data.clientEmail is string
                    && request.resource.data.message.subject is string;
      allow read: if true; // Restrict via Firebase Auth if Admin CMS switches to Firebase Auth
      allow update, delete: if false;
    }
  }
}
```
