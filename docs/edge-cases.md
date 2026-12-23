# Hey Auto · Open World — edge cases and how the game handles them

The rule behind every answer below: **the player must always have a way back to earning.** A bad run can cost
money, time and stars, but it can never leave the auto stuck with no move left. Every "you're stuck" screen
must show a button that works.

The recovery ladder, from cheapest to the last resort:

1. Drive on: worn parts slow you down but never stop you.
2. Workshop / pump with money (or on the book down to −₹150).
3. Workshop / pump with no money: **"Get me going"** — a patch-up or 10% petrol on the book, whatever the book
   says. Below −₹600 it is free ("pay me when you can").
4. Can't move: call a helper, who tows you free to the pump or workshop.
5. No helper can reach you: a mechanic comes on a scooter and patches you up where you stand.

Numbers live in `TUNE` in `src/ow/care.js`.

---

## 1. Money and the book

| # | Situation | What happens |
|---|---|---|
| 1.1 | Money runs below ₹0 | The top-left reads **"Owed in the book"**, in red. Fares pay it back automatically; nothing else to do. |
| 1.2 | Chaya, petrol or a repair costs more than you have | Allowed on the book down to −₹150 (the credit line). |
| 1.3 | The book is past −₹150 and the auto still drives | Full fixes and fill-ups wait. The card says "Take a ride first: fares pay the book off". Rides are still offered. |
| 1.4 | The book is past −₹150 **and the auto can't move** (the screenshot case: −₹270, engine and tyres gone) | Was a dead end. Now the workshop offers **"Get me going · ₹X in the book"**: engine, tyres and brakes come back to 45% worn (drivable, a little slow), at half the workshop rate, whatever the book says. |
| 1.5 | Debt so deep that a patch would pass −₹600 | The patch and the rescue petrol are free: "Chettan patches it up for nothing today". |
| 1.6 | Fines (camera or police) keep coming while in debt | Fines never take you below −₹600; the rest is let go. A run of bad luck can't leave a debt no day of fares could pay. |
| 1.7 | Some money, not enough for everything | The workshop fixes what you can pay for, most important first (engine → tyres → brakes → wiper), as long as that gets you moving: "Fix engine & tyres · ₹350". The note says what the full fix would cost. |
| 1.8 | You can afford a part, but not the one that stops the auto | You get the patch instead, so you're never sold a wiper while the engine is dead. |

## 2. Damage to the auto

| # | Situation | What happens |
|---|---|---|
| 2.1 | Potholes felt far too harsh (a hit at 18 km/h took up to 18% off the tyres; about six hits stranded you) | **Below 25 km/h a pothole is only a bump**: shake and sound, no wear. Above that, 1–4.5% wear a hit depending on speed. **Potholes alone never take tyres past "bad" (60%)**, so they can never strand you. There are about 45% fewer holes, and the cooldown between hits went from 0.8 s to 1.2 s. |
| 2.2 | Pothole pop-ups on every hit | One tip, the first time a hole actually costs wear: "Under 25 km/h they're only a bump". After that, only the shake and the sound. |
| 2.3 | Passenger stars lost to potholes | Only on hard hits (about 38 km/h and faster). |
| 2.4 | Worn tyres pulling the steering | Starts at 35% wear (was 25%) and pulls about half as hard. |
| 2.5 | One crash could wreck a part | Scrapes under impact 4 are free. No single crash does more than 30% to a part. A part only goes "gone" if it was already bad (60%+). Ten hard crashes in a row still leave the engine running. |
| 2.6 | An AI car runs into you while you're stopped (at a signal, at a stand) | Their fault: shake and sound only, no damage, no lost stars. |
| 2.7 | The workshop card said "Engine 100%", which reads as healthy | It now says how each part is: "Engine gone · Brakes bad (77% worn) · Tyres 30% worn". |
| 2.8 | After a patch, is the auto fixed? | Toast: "Patched up. It drives: get it fixed properly when you have the money". After a partial fix it lists what is still to do. |
| 2.9 | Wiper gone | It never stops the auto, so it isn't part of the patch. It costs ₹60 at most to fix properly. |
| 2.10 | Brakes "gone" | Not a stop condition, but the patch covers brakes too, so the cheapest way back is always safe to drive. |

## 3. Stuck on the road

| # | Situation | What happens |
|---|---|---|
| 3.1 | Out of petrol, engine gone, or tyres gone, away from help | The "Auto stopped" card offers a free tow to the pump or the workshop (already there). |
| 3.2 | No helper can find a road to you | Was "Try again in a moment" with nothing changing. Now a mechanic on a scooter patches you up on the spot (and gives 10% petrol if empty), on the book or free under the floor. |
| 3.3 | Out of petrol at a pump with no money | **"Fill 10% · ₹15 in the book"**, whatever the book says; enough to get to a fare. |
| 3.4 | Towed with a passenger on board | The passenger gets off and pays what's on the meter, at the lowest rating (already there). |
| 3.5 | Physically stuck (on a kerb, in a wall, off the road) | Hold R or use Unstick: back on the nearest road, facing the way traffic goes (already there; blocked during a police chase). |
| 3.6 | The police pull you over while you're broken down | Being towed cancels the chase; no rule checks while towing (already there). |

## 4. Energy

| # | Situation | What happens |
|---|---|---|
| 4.1 | Energy at 0% | You still drive, at 20 km/h at most (already there). |
| 4.2 | Tired and broke, no chaya | **Rest in the seat**: parked for 4 s, energy comes back at 0.3% a second (empty to full in about 5½ minutes). One toast the first time. A chaya is still much quicker. |

## 5. Things that already work and stay as they are

- Save and reload keep damage and the book, and the recovery ladder works the same after a reload.
- Rides aren't offered while you're stuck, being towed or standing at a shop; they come back as soon as you can drive.
- A ride that runs late or rough costs stars, never money.

## 6. Still to decide (not built)

- **A weekly "book day"**: if the book stays below −₹300 for long, chettan could ask for part of each fare
  instead of letting it ride. Needs a playtest first.
- **Pothole visibility in the new Kaloor–Kadavanthra map** (Phase 2): holes must be easy to see from the
  driver's seat, and the same rules apply (bump below 25 km/h, never past "bad").
- **Normal mode** has no damage, only fines; its money can go negative from fines. If damage comes to Normal
  mode, it should use this same ladder.
