# Founder to-do list

Everything left that only the two of you can do, in order. Do the steps top to bottom; items
inside a step can be split between you. Tick a box when it's done and tell Claude, who does the
follow-up marked **Then**.

**Who:** *Both* = decide together. *Owner* = whoever holds that account. *Either* = split freely.

**Longest wait: step 2.** The company, D-U-N-S number and Apple enrolment can take weeks and hold
up everything on iPhone, so start steps 1 and 2 first. Steps 3, 5 and 6 can go on meanwhile.

## 1. Pick the name and the domain

- [ ] **Decide if "Bustle" is final** (Both). It is also a well-known media brand. Search
      Canadian trademarks, the App Store and Google Play first. The shown name can change later;
      the ID in step 2 can't.
- [ ] **Buy the domain** (Owner), e.g. `bustleapp.ca`. Turn on two-factor sign-in at the registrar.
- [ ] **Set up one contact email on it** (Owner), e.g. `hello@…`, that you both can read.
      **Then** Claude puts it in the web pages and replaces the personal Gmail our server now
      gives London Transit.

## 2. Company and store accounts

- [ ] **Register the company** (Both). Apple needs a legal entity, not a sole proprietorship or
      trade name. Decide who can sign for it.
- [ ] **Get a D-U-N-S number** (Owner). Free from Dun & Bradstreet, but not instant.
- [ ] **Put a simple public website on the domain** (Either). Apple checks for one. Claude can
      build it with the privacy pages.
- [ ] **Confirm the app's permanent ID** (Both). Recommended: the domain reversed plus the app,
      e.g. `ca.bustleapp.app`. It can never change once a store has it.
- [ ] **Enrol with Apple as an organisation** (Owner), US$99 a year.
- [ ] **Open a Google Play organisation account** (Owner), US$25 once. An organisation account
      skips Google's 14-day test with 12 testers.
      **Then** Claude changes the app ID and makes new Android and iPhone builds. One of you signs
      in to Apple once in the terminal.

## 3. Quick account jobs

- [ ] **Fix GitHub billing** (Owner). Automatic checks have not run since 2026-12-08.
- [ ] **Decide on GitHub Pro** (Both), about US$4 a month. It lets us block merges that fail checks.
- [ ] **Turn on two-factor sign-in** (Owner) for GitHub, Expo and Google/Firebase. Fly.io has it.
- [ ] **Add the co-founder** to the Expo organisation, and decide if Firebase stays on a personal
      Google account (Both).
- [ ] **Turn on Expo's enhanced push security** (Owner), in this order, or every alert stops:
      1. Create an access token on expo.dev.
      2. Put it on the server: `~/.fly/bin/flyctl secrets set EXPO_ACCESS_TOKEN=… --app bustle-api`.
         This restarts the server. Don't paste the token into a chat.
      3. Send yourself a test alert, then switch on enhanced security in the Expo project.
      4. Send another test alert.
- [ ] **Let this PC run an Android emulator** (Owner): `sudo usermod -aG kvm $USER`, then restart
      WSL. **Then** Claude writes the automatic app tests.

## 4. Services to open before launch

- [ ] **Sentry, for crash reports** (Owner). Choose the US or Germany for storage; this can't be
      changed later. Turn on "Prevent Storing of IP Addresses". Give Claude the DSN,
      organisation and project names.
- [ ] **An uptime monitor** (Owner), so someone hears when the server is down. Set up the two
      checks described in `docs/SERVICES.md`, "Uptime monitor".
- [ ] **Move the database to Fly's Basic plan** (Owner), US$38 a month. It can restore to any
      moment; today's plan has only nightly backups, going back 3 days.
      **Then** Claude tests restoring a backup and checks how far back they go.

## 5. Check the data

- [ ] **Check all 41 campus buildings** in `data/campus/buildings.json`: code, name, place on the
      map (Either; split the list). A wrong one sends students to the wrong stop.
- [ ] **Check the term dates** in `data/campus/academic-calendar.json` against the Registrar's page:
      classes, reading weeks, holidays, exams (Either).
- [ ] **Collect more timetable files** (Either): Chrome PDF, Safari on iPhone, other students'.
      Remove names and student numbers. Look for a version that shows the building.
- [ ] **Walk a few campus routes** where our walking time looks off (Either). Ask Claude for the list.

## 6. Decide and approve

Claude's choices stand until you change them.

**Privacy and legal**
- [ ] **Read the three pages in `site/`** (Both) and fill every pink blank.
- [ ] **Confirm four promises in them** (Both): support emails deleted within 12 months; privacy
      requests answered in 30 days; changes announced in the app; you will delete someone's data
      by hand if they email their device ID.
- [ ] **Have a lawyer review the policy** (Both). Decide if you want terms of use; none are written.
- [ ] **Keep-course-names-on-the-phone setting** (Both): the spec has it, the app doesn't. Build or
      drop? Claude suggests dropping it: alerts already hide course names unless turned on.

**How alerts behave** (Both; details in `docs/DECISIONS.md`, 2026-12-08)
- [ ] **Last-bus warning:** sent 15 minutes before you must leave, when the last bus is 30–120
      minutes after class. No off switch.
- [ ] **Weather:** walks get 10% longer for rain, 25% for snow and 50% for freezing rain, when
      the forecast says 60% or more.
- [x] **Reliability figures** (approved 2026-12-24): show how often a bus runs over 5 minutes late only for weekdays, by
      hour, and only from 20 or more past trips on 10 or more days. Weekends wait for more data.
- [ ] **New-term reminder:** also send it for summer term? It does now.
- [ ] **Alert timing:** the heads-up, leave-now and update rules (`docs/DECISIONS.md`, 2026-11-25).
- [ ] **Launch defaults:** four tabs, light theme only, no accounts.
- [ ] **Live map:** in the launch version or not? It is in test builds only now.

**Wording** (Either; look in the app)
- [ ] Welcome screen, the reasons Today gives for "no trips", the building row when adding a class,
      "Was this alert right?", "Where's my bus", and the bus to your next class.

**Store answers** (Both; `docs/STORE_LISTING.md`)
- [ ] The listing text.
- [ ] Telling Apple the data is "linked to the user" (the safer answer).
- [ ] Target age 18 and over, though some first-years are 17.
- [ ] That Expo, Fly.io and Sentry's terms say they only handle data for us.

## 7. Test on real phones

- [ ] **2027-01-02, 11:00:** check the new-term reminder arrives on the Android phone.
- [ ] **From 2027-01-04, on real trips:** "I missed it", the feedback card, a leave time that changes
      as you walk, stops near me, the bus to your next class, and the trip home being skipped when
      you've already left campus.
- [ ] **On the right days:** a last-bus warning on a late evening; the weather note on a wet morning.
- [ ] **Accessibility list** in `docs/ACCESSIBILITY.md`, "Needs a phone", on one Android phone and
      one iPhone: screen reader, largest text, reduced motion (Either; iPhone after step 2).
- [ ] **Crash the first release build on purpose** once, and check what reaches Sentry.
- [ ] **Two mornings of real commutes, both of you,** using only the alerts. Launch waits for this:
      you both arrive on time, or we know why not and have fixed it.

## 8. Submit to the stores

After steps 1 to 7.

- [ ] **Publish the web pages** on the domain (Claude prepares, you approve).
- [ ] **Give a phone number and email** for the store reviewers (Owner).
- [ ] **Take screenshots and record a 30-second demo** from the release build (Either). Google also
      needs a 1024×500 banner.
- [ ] **Read the security review** with Claude's update, `docs/SECURITY_REVIEW.md` (Both).
- [ ] **Go through the release checklist** with Claude, `docs/SPEC.md` §12.0 (Both).
- [ ] **Fill in the store forms and submit** (Owner). Leave time for a rejection and a second try.

## Later, not needed for launch

- [ ] Talk to 20–30 off-campus students about why they miss buses.
- [ ] Ask the Registrar, through the USC, for a timetable file each term.
- [ ] Trip planner: pick hosting and a monthly budget, and test 30 real addresses
      (`docs/MAPS_PROVIDERS.md`).
- [ ] Coffee stops: where café data comes from. Ads: what is allowed, and who sells them.
- [ ] Always-on location: are you comfortable asking for it?

## Costs we know

| What | Cost |
|---|---|
| Apple | US$99 a year |
| Google Play | US$25 once |
| Fly database, Basic plan | US$38 a month (now US$4) |
| GitHub Pro, optional | about US$4 a month |
| Domain, company registration, lawyer, Sentry | not priced yet |
