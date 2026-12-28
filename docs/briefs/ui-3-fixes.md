# Storyboard build, round 3: fixes from a full walk through the real app

Read `docs/PROJECT.md`, `docs/storyboard/README.md`, then this. Every screen was captured with real Gemini calls and compared with the storyboard. The look is right; fix these and change nothing else. Each fix needs a test that fails on the old behaviour where one is possible.

## A. The bar must never say it did something it didn't (most important)
1. "log my usual" with no favourites answered "Snacks logged" with an empty list. "show my week" answered "Logged". "make that 3 roti" answered "Snacks logged". An executor must return what really changed; the Logged screen may appear only when a meal was really saved or edited, and it lists it. Anything else has its own true result, or says what is missing:
   - No favourites: "You have no favourites yet." and offers the last meal of this kind if there is one. Two that fit: the Which screen.
   - "show my week", "open gym", "show the menu": the page opens, with no result screen.
   - "make that 3 roti": edits the last logged meal, names it ("Dinner changed"), old and new amount. Nothing to edit: say so.
   Go through all actions one by one: with data, with no data, and with an unknown dish. Table-driven tests for all of them.
2. "swap paneer for egg curry tomorrow" when tomorrow has no plan yet: make the plan first, then show the swap.
3. "thoda", "a little", "half" means half a serving: thoda dahi is ½ katori.
4. "gym at 6, what should I eat?" asked at 6:08 PM said "Before, around 5". Use the time now: if the time has passed, plan only what is still ahead. Never suggest fried snacks before exercise if anything else is on the menu; if nothing is, say what to have after.

## B. Photo labels
5. No dish label appears on any photo, because FIND never returns positions. Add an optional `box_2d` ([ymin, xmin, ymax, xmax], 0 to 1000) to the FIND schema and prompt, validate it on the server (four finite numbers in range, min below max, not the whole picture), and pass it through the streaming stage and the result as the label position. Labels sit on their food after the photo is cropped to fit,
   never overlap and never leave the picture. Compare with `screens/Reading.png` and `screens/Result.png`. The same dish found twice ("paneer curry" twice) is one line with the amounts added.

## C. First time and targets
6. A new user's profile comes filled with the storyboard's sample person (20, male, 68 kg, 174 cm). It must start empty: underlined blanks that say what goes there ("age", "weight"), and "That's me" works only when all are filled. Never save a value the person didn't choose.

## D. Tray
7. The approved tray looks taller than the app's: 306 wide by 225 high at the rim at 390 px, about 1.36 to 1, against 1.6 to 1 now. The storyboard pictures are the target. Match the silhouette in `docs/storyboard/tray/t-dinner.webp` by raising the camera and, if needed, a vertical factor in the projection. It must still look right while dragged.
8. The shadow is fainter than the storyboard's, and its edge is cut off at the right side of the box. Match the soft grey shadow in the pictures, with no cut edge.
9. Four idlis show as three. Counted food shows the real count up to 5 for idli, puri, samosa, vada and egg too. Samosas and other dry snacks go in the large well at a natural size, not tiny in a small one.

## E. Suggestions
10. After a 54 g protein meal it suggested "Add 1 katori of rice: about 4 g protein". Suggest something only if it adds at least 5 g protein, protein is still short today, and it fits the calories left. Rice, chapati and sweets are never a protein suggestion. Otherwise show no suggestion.
11. When a suggestion is shown with many dishes it was hidden under the button. It is always visible: put it first when the list is long.

## F. Details
12. Commas and full stops have gaps around them: "2 , 680 kcal", "male ,", "a day .". They come from another font or from fixed-width figures. Fix it everywhere, and check numbers, prices with ₹ and Hindi text.
13. Machine help: the "Photograph machine" button is a huge block. It is 54 px like the others.
14. "You and your targets" and "Allergies and dislikes" repeat the top bar title as a heading. Show it once.
15. "Where the numbers come from" must not name files. The report card before 3 days shows no "Send" line. Zero-protein days in Week show a dash, not "0 g".

## Swarm split
`agent` (A), `photo` (B), `first-time` (C, 13, 14, 15), `tray` (D), `home` (E, 11), `design` (12), `verifier-code`, `verifier-look`, and the coordinator for shared files. Each file has one owner. Finish only when both verifiers sign off, then report in a few lines and end with PHASE COMPLETE.
