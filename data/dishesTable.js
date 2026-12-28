/**
 * Plain ES module mirror of data/dishes.csv (no node:fs, no Vite ?raw).
 * Single source of truth for portion sizes, per-meal limits, meal share caps,
 * and typical nutrition values shared by server and client.
 */

import { getVagueDishInfo, matchDish } from './dishMatch.js';

export const KATORI_GRAMS = 150;
export const CUP_GRAMS = 150;
export const GLASS_GRAMS = 200;
export const TBSP_GRAMS = 15;
export const TSP_GRAMS = 5;
export const PLATE_GRAMS = 250;
export const HANDFUL_GRAMS = 15;

export const MEAL_MAX_SHARE = Object.freeze({
  breakfast: 0.30,
  lunch: 0.40,
  snacks: 0.20,
  dinner: 0.40,
});

/**
 * Normalizes a dish name by trimming, lowercasing, stripping basic punctuation
 * `()[].,'"-`, and collapsing whitespace.
 * @param {unknown} name
 * @returns {string}
 */
export function cleanDishName(name) {
  if (typeof name !== 'string') {
    return '';
  }
  return name
    .toLowerCase()
    .replace(/[()[\].,'"-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const RAW_ROWS = [
  ['Chapati', 'roti|phulka|fulka|tawa roti', 300, 10, 53.3, 4.4, 'wheat', 'pieces', 40, 4],
  ['Butter Chapati', 'butter roti|ghee roti|ghee chapati', 340, 9.5, 50, 11, 'milk|wheat', 'pieces', 40, 4],
  ['Tandoori Roti', 'tandoori chapati', 295, 9.5, 55, 4, 'wheat', 'pieces', 40, 4],
  ['Plain Naan', 'naan', 310, 9, 55, 6, 'milk|wheat', 'pieces', 70, 3],
  ['Butter Naan', 'garlic naan|garlic butter naan', 345, 8.5, 52, 11.5, 'milk|wheat', 'pieces', 70, 3],
  ['Plain Paratha', 'paratha|tawa paratha|triangle paratha', 315, 7.5, 46, 11, 'wheat', 'pieces', 70, 3],
  ['Aloo Paratha', 'alu paratha|potato paratha', 265, 5.5, 38, 10, 'wheat', 'pieces', 70, 3],
  ['Paneer Paratha', 'cottage cheese paratha', 285, 9.5, 35, 12, 'milk|wheat', 'pieces', 70, 3],
  ['Gobi Paratha', 'gobhi paratha|cauliflower paratha', 250, 5.5, 36, 9, 'wheat', 'pieces', 70, 3],
  ['Onion Paratha', 'pyaz paratha|pyaaz paratha', 260, 5.5, 38, 9.5, 'wheat', 'pieces', 70, 3],
  ['Methi Paratha', 'thepla|fenugreek paratha', 280, 7, 40, 10, 'wheat', 'pieces', 70, 3],
  ['Laccha Paratha', 'lachha paratha|layered paratha', 340, 7, 45, 14.5, 'wheat', 'pieces', 70, 3],
  ['Puri', 'poori|wheat poori', 350, 7.5, 46, 15, 'wheat', 'pieces', 25, 6],
  ['Bhatura', 'bhature|bhatoora', 340, 7.5, 45, 14.5, 'milk|wheat', 'pieces', 70, 2],
  ['Kulcha', 'plain kulcha|aloo kulcha', 295, 8, 50, 7, 'milk|wheat', 'pieces', 70, 3],
  ['Missi Roti', 'besan roti', 290, 11, 46, 6.5, 'wheat', 'pieces', 40, 4],
  ['Bhakri', 'jowar bhakri|bajra roti', 265, 7, 51, 3.5, '', 'pieces', 70, 3],
  ['Bread Slice', 'white bread|brown bread|toast|bread', 265, 8.5, 49, 3.5, 'wheat', 'slice', 35, 4],
  ['Butter Toast', 'bread butter|toast with butter', 340, 7.5, 41, 16, 'milk|wheat', 'slice', 35, 4],
  ['Jam Toast', 'bread jam|toast with jam', 280, 6, 56, 3, 'wheat', 'slice', 35, 4],
  ['Steamed Rice', 'plain rice|boiled rice|chawal|rice|white rice', 130, 2.7, 28.2, 0.3, '', 'katori', 150, 2],
  ['Jeera Rice', 'cumin rice', 165, 3.2, 29, 4, '', 'katori', 150, 2],
  ['Veg Pulao', 'vegetable pulao|veg pulav|pulao', 160, 3.5, 27, 4.2, '', 'katori', 150, 2],
  ['Peas Pulao', 'matar pulao|mattar pulao', 160, 3.8, 27.5, 3.8, '', 'katori', 150, 2],
  ['Veg Biryani', 'biryani|vegetable biryani', 175, 4, 27, 5.5, 'milk', 'katori', 150, 2],
  ['Chicken Biryani', 'murgh biryani', 195, 11, 22, 7, 'milk', 'katori', 150, 2],
  ['Egg Biryani', 'anda biryani', 185, 7.5, 23, 6.8, 'egg|milk', 'katori', 150, 2],
  ['Curd Rice', 'dahi chawal|thayir sadam', 125, 3.5, 19, 3.8, 'milk|mustard', 'katori', 150, 2],
  ['Lemon Rice', 'chitranna|nimbu chawal', 170, 3, 29, 4.5, 'peanut|mustard', 'katori', 150, 2],
  ['Tamarind Rice', 'puliyogare|pulihora', 180, 3.2, 31, 4.8, 'peanut|sesame|mustard', 'katori', 150, 2],
  ['Tomato Rice', 'tamatar chawal', 155, 3, 26, 4.2, 'mustard', 'katori', 150, 2],
  ['Khichdi', 'dal khichdi|moong dal khichdi|masala khichdi', 125, 4.2, 20.5, 2.8, '', 'katori', 150, 2],
  ['Veg Fried Rice', 'fried rice|chinese fried rice', 175, 3.5, 27, 5.8, 'soya', 'katori', 150, 2],
  ['Egg Fried Rice', 'anda fried rice', 190, 6.5, 25, 7, 'egg|soya', 'katori', 150, 2],
  ['Schezwan Fried Rice', 'schezwan rice', 180, 3.5, 27, 6.2, 'soya', 'katori', 150, 2],
  ['Yellow Dal', 'dal tadka|dal fry|arhar dal|toor dal|moong dal|dal', 110, 6, 15, 3, '', 'katori', 150, 2],
  ['Dal Makhani', 'kaali dal|black dal|urad dal makhani', 150, 5.5, 14, 8, 'milk', 'katori', 150, 2],
  ['Masoor Dal', 'red lentil dal', 108, 6.2, 14.8, 2.6, '', 'katori', 150, 2],
  ['Chana Dal', 'bengal gram dal', 125, 6.8, 17.5, 3, '', 'katori', 150, 2],
  ['Dal Palak', 'spinach dal', 105, 5.8, 13.5, 3, '', 'katori', 150, 2],
  ['Rajma', 'rajma masala|rajma curry|kidney beans curry', 135, 6.5, 18.5, 3.8, '', 'katori', 150, 1.5],
  ['Chole', 'chana masala|chhole|chickpea curry|kabuli chana', 150, 6.8, 20.5, 4.5, '', 'katori', 150, 1.5],
  ['Kala Chana', 'black chana curry|desi chana', 140, 7.5, 19, 3.8, '', 'katori', 150, 1.5],
  ['Sambar', 'sambhar|south indian sambar', 75, 3.2, 11, 2, 'mustard', 'katori', 150, 2],
  ['Rasam', 'tomato rasam', 40, 1.2, 6.5, 1, 'mustard', 'katori', 150, 2],
  ['Kadhi Pakora', 'kadhi|punjabi kadhi|besan kadhi', 120, 4, 11.5, 6.5, 'milk|mustard', 'katori', 150, 2],
  ['Kootu', 'vegetable kootu', 95, 4, 12, 3.5, 'mustard', 'katori', 150, 1.5],
  ['Aloo Gobi', 'aloo gobhi|potato cauliflower', 115, 2.5, 14.5, 5.2, '', 'katori', 150, 1.5],
  ['Aloo Matar', 'aloo mutter|potato peas curry', 110, 3, 14, 4.5, '', 'katori', 150, 1.5],
  ['Aloo Jeera', 'jeera aloo|cumin potatoes', 135, 2.5, 19.5, 5.2, '', 'katori', 150, 1.5],
  ['Dum Aloo', 'kashmiri dum aloo|aloo dum', 145, 2.5, 16, 7.8, 'milk', 'katori', 150, 1.5],
  ['Aloo Palak', 'spinach potato', 100, 2.8, 12, 4.5, '', 'katori', 150, 1.5],
  ['Bhindi Masala', 'aloo bhindi|bhindi do pyaza|okra fry', 125, 2.5, 11, 8, '', 'katori', 150, 1.5],
  ['Mix Veg', 'sabzi|curry|mixed vegetable curry|mix veg sabzi|veg jalfrezi', 115, 3, 11.5, 6.2, '', 'katori', 150, 1.5],
  ['Baingan Bharta', 'brinjal bharta|roasted eggplant', 105, 2, 9.5, 6.5, '', 'katori', 150, 1.5],
  ['Aloo Baingan', 'potato brinjal curry', 105, 2.2, 12.5, 5, '', 'katori', 150, 1.5],
  ['Cabbage Sabzi', 'patta gobhi|cabbage poriyal|cabbage peas', 85, 2.2, 8.5, 4.8, 'mustard', 'katori', 150, 1.5],
  ['Lauki Sabzi', 'ghiya|bottle gourd curry|lauki chana', 75, 1.8, 8.5, 3.8, '', 'katori', 150, 1.5],
  ['Turai Sabzi', 'tori|ridge gourd curry', 70, 1.5, 7.5, 3.8, '', 'katori', 150, 1.5],
  ['Tinda Masala', 'apple gourd curry', 75, 1.8, 8, 4, '', 'katori', 150, 1.5],
  ['Karela Sabzi', 'bharwa karela|bitter gourd fry', 120, 2.5, 10, 7.8, '', 'katori', 150, 1.5],
  ['Matar Mushroom', 'mushroom masala|mushroom mutter', 120, 4.2, 9, 7.5, '', 'katori', 150, 1.5],
  ['Soya Chunks Curry', 'nutrela|soybean curry|soya keema', 140, 12, 11, 5.2, 'soya', 'katori', 150, 1.5],
  ['Veg Kofta', 'malai kofta|lauki kofta', 185, 4, 13, 13, 'milk|tree_nuts', 'katori', 150, 1.5],
  ['Veg Korma', 'vegetable kurma|navratan korma', 145, 3.2, 12, 9.2, 'milk|tree_nuts', 'katori', 150, 1.5],
  ['Sukha Chana', 'chana masala dry', 165, 8, 23, 4.5, '', 'katori', 150, 1.5],
  ['Methi Aloo', 'fenugreek potato', 120, 2.8, 15, 5.5, '', 'katori', 150, 1.5],
  ['Shimla Mirch Aloo', 'capsicum potato', 110, 2.2, 14, 5, '', 'katori', 150, 1.5],
  ['Kathal Sabzi', 'jackfruit curry', 135, 2.8, 16, 6.5, '', 'katori', 150, 1.5],
  ['Gatte Ki Sabzi', 'besan gatta', 155, 5.5, 15, 8, 'milk', 'katori', 150, 1.5],
  ['Veg Manchurian', 'gobi manchurian|manchurian gravy', 165, 3.5, 20, 7.8, 'wheat|soya', 'katori', 150, 1.5],
  ['Chole Bhature', 'chhole bhature', 270, 7, 34, 11.5, 'milk|wheat', 'plate', 350, 1],
  ['Paneer Butter Masala', 'paneer makhani|shahi paneer', 215, 7.5, 8.2, 17, 'milk|tree_nuts', 'katori', 150, 1.5],
  ['Kadai Paneer', 'karahi paneer', 190, 8, 7.5, 14.2, 'milk', 'katori', 150, 1.5],
  ['Matar Paneer', 'mutter paneer', 175, 7.8, 9.5, 11.8, 'milk', 'katori', 150, 1.5],
  ['Palak Paneer', 'saag paneer', 160, 8, 6.5, 11.5, 'milk', 'katori', 150, 1.5],
  ['Paneer Bhurji', 'scrambled paneer', 205, 11, 5.5, 15.5, 'milk', 'katori', 150, 1.5],
  ['Chilli Paneer', 'chilli paneer dry|chilli paneer gravy', 195, 9, 11, 12.8, 'milk|wheat|soya', 'katori', 150, 1.5],
  ['Paneer Tikka', 'tandoori paneer', 210, 13, 6, 15, 'milk', 'pieces', 30, 6],
  ['Paneer Do Pyaza', 'paneer pyaaza', 185, 8.5, 8, 13.2, 'milk', 'katori', 150, 1.5],
  ['Paneer Tikka Roll', 'roll|veg roll|kathi roll|paneer kathi roll|paneer wrap', 235, 9.5, 26, 10.2, 'milk|wheat', 'pieces', 140, 2],
  ['Plain Paneer', 'raw paneer|cottage cheese', 265, 18.3, 3.5, 20, 'milk', 'katori', 150, 1.5],
  ['Boiled Egg', 'anda|egg boiled', 155, 13, 1.1, 10.6, 'egg', 'pieces', 50, 3],
  ['Egg Curry', 'anda curry', 155, 9.5, 6.5, 10, 'egg', 'katori', 150, 1.5],
  ['Egg Bhurji', 'anda bhurji|scrambled eggs', 175, 11, 4.5, 12.5, 'egg', 'katori', 150, 1.5],
  ['Plain Omelette', 'omelette|egg omelette|masala omelette', 185, 11.5, 3, 14, 'egg', 'pieces', 100, 3],
  ['Bread Omelette', 'egg sandwich|omelette bread', 235, 10.5, 24, 10.8, 'egg|wheat', 'pieces', 140, 2],
  ['Chicken Curry', 'murgh curry|home style chicken curry', 165, 15, 5, 9.5, 'milk', 'katori', 150, 1.5],
  ['Butter Chicken', 'murgh makhani', 195, 13.5, 7.5, 12.2, 'milk|tree_nuts', 'katori', 150, 1.5],
  ['Kadai Chicken', 'karahi chicken', 175, 15.5, 5.5, 10, '', 'katori', 150, 1.5],
  ['Chicken Tikka', 'tandoori chicken', 180, 21, 3.5, 9, 'milk', 'pieces', 30, 6],
  ['Chilli Chicken', 'chicken manchurian', 185, 14.5, 11, 9.2, 'wheat|soya', 'katori', 150, 1.5],
  ['Chicken Roll', 'chicken kathi roll|chicken wrap', 235, 13.5, 24, 9.5, 'wheat', 'pieces', 140, 2],
  ['Egg Roll', 'anda roll|egg kathi roll', 225, 9.5, 25, 9.5, 'egg|wheat', 'pieces', 140, 2],
  ['Fish Curry', 'machli curry', 145, 14.5, 4.5, 7.5, 'fish|mustard', 'katori', 150, 1.5],
  ['Fish Fry', 'fried fish', 215, 18, 7, 12.8, 'fish|wheat', 'pieces', 80, 2],
  ['Poha', 'kanda poha|aloo poha|flattened rice', 140, 3, 25, 3.2, 'peanut|mustard', 'katori', 150, 2],
  ['Upma', 'suji upma|rava upma', 145, 3.5, 23.5, 4, 'wheat|mustard', 'katori', 150, 2],
  ['Idli', 'plain idli|steamed idli|rava idli', 145, 4.5, 29, 1.2, '', 'pieces', 40, 4],
  ['Medu Vada', 'vada|uzhunnu vada|sambar vada', 270, 7, 28, 14.5, '', 'pieces', 40, 2],
  ['Plain Dosa', 'dosa|sada dosa', 215, 5, 36, 5.5, '', 'pieces', 100, 2],
  ['Masala Dosa', 'aloo masala dosa', 195, 4.2, 30, 6.5, 'mustard', 'pieces', 180, 2],
  ['Uttapam', 'onion uttapam|veg uttapam|uthappam', 175, 4.8, 28, 4.8, '', 'pieces', 150, 2],
  ['Besan Chilla', 'besan cheela|gram flour pancake', 185, 9, 21, 7, '', 'pieces', 100, 2],
  ['Moong Dal Chilla', 'moong chilla', 165, 9.5, 19, 5.5, '', 'pieces', 100, 2],
  ['Semiya Upma', 'vermicelli upma|sevai', 155, 3.8, 26, 4, 'wheat|mustard', 'katori', 150, 2],
  ['Pongal', 'ven pongal|khara pongal', 160, 4.2, 23, 5.6, 'milk|tree_nuts', 'katori', 150, 2],
  ['Daliya', 'dalia|broken wheat porridge|sweet daliya', 115, 3.5, 21, 1.8, 'wheat', 'katori', 150, 2],
  ['Oats Porridge', 'masala oats|milk oats', 105, 4, 17, 2.3, 'milk', 'katori', 150, 2],
  ['Cornflakes with Milk', 'cornflakes', 95, 3.2, 17.5, 1.4, 'milk', 'katori', 150, 2],
  ['Sprouts Salad', 'moong sprouts|kala chana sprouts', 105, 7.5, 16.5, 1, '', 'katori', 80, 2],
  ['Pav Bhaji', 'pao bhaji', 180, 4, 25, 7, 'milk|wheat', 'katori', 150, 1.5],
  ['Misal Pav', 'usal pav', 175, 5.5, 24, 6.2, 'wheat', 'katori', 150, 1.5],
  ['Aloo Sabzi', 'puri bhaji|aloo rasedar', 100, 2, 14.5, 3.8, '', 'katori', 150, 1.5],
  ['Samosa', 'aloo samosa|punjabi samosa', 275, 4.5, 32, 14.2, 'wheat', 'pieces', 65, 2],
  ['Kachori', 'dal kachori|pyaz kachori', 310, 6, 33, 17, 'wheat', 'pieces', 65, 2],
  ['Bread Pakora', 'bread pakoda', 265, 6, 28, 14.2, 'wheat', 'pieces', 65, 2],
  ['Onion Pakora', 'pyaz pakoda|bhajiya|kanda bhaji', 285, 5.5, 28, 16.8, '', 'pieces', 20, 6],
  ['Aloo Bonda', 'batata vada|aloo vada', 235, 4.2, 28, 11.8, 'mustard', 'pieces', 65, 2],
  ['Veg Cutlet', 'vegetable cutlet|aloo tikki', 215, 4.5, 27, 10, 'wheat', 'pieces', 65, 2],
  ['Veg Sandwich', 'sandwich|grilled veg sandwich|club sandwich', 195, 5.5, 26, 7.5, 'wheat', 'pieces', 140, 2],
  ['Cheese Sandwich', 'grilled cheese sandwich', 265, 9, 24, 14.8, 'milk|wheat', 'pieces', 140, 2],
  ['Paneer Sandwich', 'grilled paneer sandwich', 235, 10, 22, 11.8, 'milk|wheat', 'pieces', 140, 2],
  ['Veg Burger', 'burger|aloo tikki burger', 245, 6, 30, 11.2, 'wheat|sesame', 'pieces', 140, 2],
  ['Veg Chowmein', 'hakka noodles|veg noodles|chowmein', 165, 4, 25, 5.5, 'wheat|soya', 'katori', 150, 2],
  ['Egg Noodles', 'egg chowmein', 185, 7, 23, 7.2, 'egg|wheat|soya', 'katori', 150, 2],
  ['Masala Maggi', 'maggi|instant noodles', 170, 4, 24, 6.5, 'wheat', 'katori', 150, 2],
  ['White Sauce Pasta', 'pasta|macaroni', 175, 5, 23, 7, 'milk|wheat', 'katori', 150, 2],
  ['Red Sauce Pasta', 'masala pasta', 145, 4.5, 23.5, 3.6, 'wheat', 'katori', 150, 2],
  ['Veg Momos', 'steamed momos', 175, 5.5, 27, 5, 'wheat', 'pieces', 30, 6],
  ['French Fries', 'finger chips', 295, 3.5, 38, 14.5, '', 'plate', 100, 2],
  ['Dhokla', 'khaman dhokla', 155, 5.5, 24, 4, 'sesame|mustard', 'pieces', 35, 4],
  ['Bhel Puri', 'bhelpuri|jhalmuri', 195, 4.5, 31, 6, 'peanut|wheat', 'katori', 150, 2],
  ['Roasted Peanuts', 'singdana|moongfali', 575, 25, 18, 45, 'peanut', 'tablespoon', 15, 2],
  ['Curd', 'dahi|plain yogurt|yogurt', 60, 3.5, 4.7, 3, 'milk', 'katori', 150, 2],
  ['Boondi Raita', 'raita|veg raita|cucumber raita', 85, 3.5, 7.5, 4.5, 'milk', 'katori', 150, 2],
  ['Papad', 'roasted papad', 355, 21, 58, 4, '', 'pieces', 15, 2],
  ['Fried Papad', 'tala papad', 430, 17, 48, 19, '', 'pieces', 15, 2],
  ['Green Salad', 'salad|kachumber|cucumber tomato salad', 25, 1.2, 4.5, 0.2, '', 'katori', 80, 2],
  ['Coconut Chutney', 'nariyal chutney', 185, 2.8, 8, 16, 'mustard', 'tablespoon', 15, 2],
  ['Green Chutney', 'chutney|mint chutney|pudina chutney|dhaniya chutney', 55, 2, 7.5, 2, '', 'tablespoon', 15, 2],
  ['Tamarind Chutney', 'imli chutney|meethi chutney', 180, 1, 42, 0.5, '', 'tablespoon', 15, 2],
  ['Tomato Ketchup', 'ketchup|tomato sauce', 110, 1.2, 26, 0.2, '', 'tablespoon', 15, 2],
  ['Butter', 'table butter|amul butter|salted butter', 720, 0.8, 0.1, 80, 'milk', 'tablespoon', 15, 2],
  ['Fruit Jam', 'jam|mixed fruit jam', 270, 0.4, 67, 0.1, '', 'tablespoon', 15, 2],
  ['Peanut Butter', 'creamy peanut butter|crunchy peanut butter', 595, 25, 20, 46, 'peanut', 'tablespoon', 15, 2],
  ['Mango Pickle', 'achar|achaar|pickle|mixed pickle', 185, 2, 10, 15, 'mustard', 'tablespoon', 15, 2],
  ['Milk', 'boiled milk|toned milk|warm milk', 62, 3.2, 4.8, 3.2, 'milk', 'cup', 150, 2],
  ['Cheese Slice', 'processed cheese|cheese cube', 310, 20, 2, 25, 'milk', 'slice', 20, 2],
  ['Tea', 'chai|masala chai|milk tea', 55, 1.8, 7.5, 2, 'milk', 'cup', 150, 2],
  ['Coffee', 'milk coffee|hot coffee|filter coffee', 65, 2, 8.5, 2.5, 'milk', 'cup', 150, 2],
  ['Black Tea', 'lemon tea', 15, 0.2, 3.5, 0, '', 'cup', 150, 2],
  ['Black Coffee', 'americano', 5, 0.3, 0.8, 0, '', 'cup', 150, 2],
  ['Cold Coffee', 'iced coffee', 95, 2.8, 13, 3.5, 'milk', 'glass', 200, 2],
  ['Buttermilk', 'chaas|chaach|mattha', 30, 1.5, 2.5, 1.5, 'milk', 'glass', 200, 2],
  ['Sweet Lassi', 'lassi', 95, 3, 13.5, 3.2, 'milk', 'glass', 200, 2],
  ['Banana Shake', 'shake|milkshake|banana milkshake', 105, 2.8, 17.5, 2.6, 'milk', 'glass', 200, 2],
  ['Mango Shake', 'mango milkshake', 110, 2.5, 19, 2.6, 'milk', 'glass', 200, 2],
  ['Nimbu Pani', 'lemonade|shikanji', 40, 0.1, 10, 0, '', 'glass', 200, 2],
  ['Banana', 'ripe banana|kela', 90, 1.1, 22.8, 0.3, '', 'pieces', 110, 2],
  ['Apple', 'seb', 52, 0.3, 13.8, 0.2, '', 'pieces', 150, 2],
  ['Gulab Jamun', 'gulab jamoon', 320, 4, 52, 11, 'milk|wheat', 'pieces', 40, 2],
  ['Rasgulla', 'rosogolla', 185, 4, 40, 1, 'milk', 'pieces', 40, 2],
  ['Rice Kheer', 'kheer|payasam', 140, 3.8, 22, 4, 'milk|tree_nuts', 'katori', 100, 2],
  ['Suji Halwa', 'halwa|sheera|rava kesari', 245, 3, 38, 9, 'milk|tree_nuts|wheat', 'katori', 100, 2],
  ['Gajar Halwa', 'carrot halwa', 225, 3.5, 30, 10, 'milk|tree_nuts', 'katori', 100, 2],
  ['Jalebi', 'crispy jalebi', 365, 3.2, 62, 11.5, 'wheat', 'pieces', 40, 2],
  ['Besan Laddu', 'besan ladoo', 450, 9, 52, 23, 'milk', 'pieces', 45, 2],
  ['Boondi Laddu', 'motichoor laddu', 390, 5.5, 61, 14, 'milk|tree_nuts', 'pieces', 45, 2],
  ['Vermicelli Kheer', 'seviyan kheer|semiya payasam', 145, 3.8, 23, 4.2, 'milk|tree_nuts|wheat', 'katori', 100, 2],
  ['Custard', 'fruit custard', 115, 3, 19, 3, 'milk', 'katori', 100, 2],
  ['Ice Cream', 'vanilla ice cream', 205, 3.5, 24, 10.5, 'milk', 'katori', 100, 2],
  ['Fryums', 'fryum|papad pieces|papad curls|farfar|kachri|wheel fryums', 480, 4.5, 65, 22, '', 'handful', 15, 2],
  ['Fruit Juice', 'juice|mixed fruit juice|orange juice|mango juice', 45, 0.4, 11, 0.1, '', 'glass', 200, 2],
  ['Veg Soup', 'soup|tomato soup|sweet corn soup|manchow soup', 45, 1.2, 7.5, 1.1, '', 'katori', 150, 2],
  ['Cake Slice', 'cake|pastry|sponge cake|fruit cake', 340, 5, 50, 13.5, 'egg|milk|wheat', 'slice', 60, 2],
  ['Ghee', 'desi ghee|clarified butter', 900, 0, 0, 100, 'milk', 'tablespoon', 15, 2],
  ['Sugar', 'white sugar|brown sugar|cheeni|chini', 395, 0, 99, 0, '', 'tablespoon', 15, 2],
];

export const DISH_ROWS = Object.freeze(
  RAW_ROWS.map(([dish, otherNamesRaw, kcal, protein, carbs, fat, allergensRaw, unit, gramsPerUnit, maxPerMeal]) =>
    Object.freeze({
      dish,
      otherNames: Object.freeze(
        otherNamesRaw
          ? otherNamesRaw.split('|').map((s) => s.trim()).filter(Boolean)
          : []
      ),
      per100g: Object.freeze({ kcal, protein, carbs, fat }),
      allergens: Object.freeze(
        allergensRaw
          ? allergensRaw.split('|').map((s) => s.trim()).filter(Boolean)
          : []
      ),
      unit,
      gramsPerUnit,
      maxPerMeal,
    })
  )
);

const SPEC_MAP = new Map();
for (const row of DISH_ROWS) {
  const cleanedDish = cleanDishName(row.dish);
  if (cleanedDish && !SPEC_MAP.has(cleanedDish)) {
    SPEC_MAP.set(cleanedDish, row);
  }
}
for (const row of DISH_ROWS) {
  for (const alias of row.otherNames) {
    const cleanedAlias = cleanDishName(alias);
    if (cleanedAlias && !SPEC_MAP.has(cleanedAlias)) {
      SPEC_MAP.set(cleanedAlias, row);
    }
  }
}

/**
 * Shared spelling-tolerant lookup against DISH_ROWS (`dish` or `otherNames`).
 * Tries exact cleaned-name match first, then falls back to `matchDish`.
 * Returns a cloned record or null.
 * @param {unknown} name
 */
export function findDishSpec(name) {
  const cleaned = cleanDishName(name);
  if (!cleaned) {
    return null;
  }
  const hit = SPEC_MAP.get(cleaned) ?? matchDish(name, DISH_ROWS);
  if (!hit) {
    return null;
  }
  const vagueInfo = getVagueDishInfo(name);
  const allergensKnown = !vagueInfo;
  return {
    dish: hit.dish,
    otherNames: [...hit.otherNames],
    per100g: { ...hit.per100g },
    allergens: allergensKnown ? [...hit.allergens] : [],
    allergensKnown,
    couldBeMeatOrEgg: Boolean(vagueInfo?.couldBeMeatOrEgg),
    couldBeEgg: Boolean(vagueInfo?.couldBeEgg),
    unit: hit.unit,
    gramsPerUnit: hit.gramsPerUnit,
    maxPerMeal: hit.maxPerMeal,
  };
}
