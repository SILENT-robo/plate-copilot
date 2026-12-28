# Fix: a saved plan ignores an allergy set later

Safety fix. The home screen design is the owner's choice: do not change its layout, colours or features. Touch only the files these points need.

Seen in the app: today's plan had Paneer Curry and Dal Makhani for dinner. The user then set a milk allergy under Profile. Today still showed "Plan: Chapati, Paneer Curry" with "Ate as planned" and no warning. Tomorrow's new plan was correct.

1. When allergies, disliked dishes or diet change, every saved plan for today and later that holds a dish which no longer fits is out of date. Remove those dishes from what is shown at once, and make the plan again for today and tomorrow if they had one. If remaking fails or there is no
   connection, keep the plan without those dishes and say "Some dishes were removed because of your allergies". Meals already logged never change. Changing targets also makes today's plan out of date.
2. As a second guard that does not depend on point 1: everywhere a planned dish, add-on, next best bite or "Ate as planned" is shown or logged (Today, diary, + menu, tomorrow, full day plan, adjust rest of day), filter through the same allergen and dislike module. A dish that contains an allergen, or whose ingredients are
   not known for a user with an allergy, is never offered. If nothing is left, "Ate as planned" is not shown.
3. Favourites and "Same as last time" are the user's own meals, so keep them, but show "Contains milk" or "Ingredients not known" next to them.
4. In `data/dishes.csv`, curries usually finished with curd, cream or cashew paste (such as chicken curry, korma, kofta, butter dishes) follow the rule "when unsure, include the allergen". Check every row once more against that rule, including milk in sweets, wheat in breaded or battered food, mustard in tempered dishes, and nuts in
   rich gravies. Do not list allergens that have no reason to be there.

Tests: the exact case above, each entry point in point 2, dislikes, diet change, failed remake, logged meals unchanged, and no request containing the allergy list. Run npm test and npm run build. Report in a few lines and end with PHASE COMPLETE.
