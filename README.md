# HelloStranger

A modern country- and city-based public chatroom starter. Built with vanilla JavaScript, Vite and Supabase.

## Included
- Responsive landing page and room discovery/search/filter UI
- Guest display names stored locally in the visitor's browser
- Supabase email/password sign-up and sign-in
- Public room creation for signed-in users
- Public room messages with Supabase Realtime updates
- Database schema with row-level security policies
- Vercel-ready Vite project

## Important status
This is an initial MVP starter, not a fully moderated production social network. Before opening it to the public, add email verification/rate limits, reporting and blocking, moderation tools, anti-spam controls, privacy/terms pages, and stronger guest identity controls. Guest display names are not verified identities. Public messages are visible to anyone.

## 1. Create the database tables
1. Open your Supabase project dashboard.
2. Go to **SQL Editor** and create a new query.
3. Open `supabase/schema.sql` from this project, copy all of it into the SQL Editor, and run it.
4. Confirm that `rooms` and `messages` tables exist in Table Editor.

The schema enables public room reading and public message posting, including anonymous guest posting. It restricts room creation to authenticated users. Review and strengthen policies before a public launch.

## 2. Get Supabase browser credentials
In Supabase, open **Project Settings → API** (or **Data API / API Keys**, depending on dashboard layout).
Copy:
- Project URL
- Publishable key (preferred) or legacy `anon` key

Never use the `service_role` or secret key in this browser application.

## 3. Run locally
Create a file named `.env` in the project root using `.env.example` as a template:

```env
VITE_SUPABASE_URL=https://YOUR_PROJECT_ID.supabase.co
VITE_SUPABASE_ANON_KEY=YOUR_PUBLISHABLE_OR_ANON_KEY
```

Then run:

```bash
npm install
npm run dev
```

## 4. Upload to GitHub without using Terminal
1. Open your `hellostranger` repository on GitHub.
2. Choose **Add file → Upload files**.
3. Upload the project files and folders from this ZIP. Do not upload `.env` or any real credentials.
4. Commit the upload to the `main` branch.

## 5. Deploy on Vercel
1. In Vercel choose **Add New → Project**.
2. Import the `hellostranger` GitHub repository.
3. Framework preset: **Vite**. Build command: `npm run build`. Output directory: `dist`.
4. In **Environment Variables**, add:
   - `VITE_SUPABASE_URL` = your Supabase Project URL
   - `VITE_SUPABASE_ANON_KEY` = your Supabase publishable/anon key
5. Deploy. If you change environment variables later, redeploy.

## 6. Enable email sign-up
In Supabase, open **Authentication → URL Configuration** and set your deployed Vercel URL as the Site URL. Add it to Redirect URLs too. Configure your desired email confirmation settings under Authentication.

## Known MVP limitations
- Guests can post messages but are not persistent accounts; their display name is stored in the current browser only.
- Sample cards are previews until the SQL schema is run; after setup, database rooms appear alongside the preview cards.
- No direct messages, friend system, avatars, room moderators, report/block features, or automated abuse detection yet.
- Public chat is public. Do not encourage users to share sensitive personal information.
