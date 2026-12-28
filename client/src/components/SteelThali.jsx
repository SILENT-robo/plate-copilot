import React, { useId, useMemo } from "react";
import { cleanDishName } from "../lib/allergens.js";
import "./SteelThali.css";

const WELLS = {
  katori1: { id: "katori1", shape: "circle", cx: 74, cy: 74, r: 41 },
  katori2: { id: "katori2", shape: "circle", cx: 180, cy: 74, r: 41 },
  katori3: { id: "katori3", shape: "circle", cx: 286, cy: 74, r: 41 },
  lowerLeft: { id: "lowerLeft", shape: "rect", x: 32, y: 132, width: 116, height: 106, rx: 24, cx: 90, cy: 185 },
  mainPlate: { id: "mainPlate", shape: "rect", x: 162, y: 132, width: 166, height: 106, rx: 24, cx: 245, cy: 185 }
};

function getItemName(item) {
  if (!item || typeof item !== "object") return "";
  return String(item.item || item.dish || item.name || "").trim();
}

function getItemCount(item) {
  if (typeof item.grams === "number" && Number.isFinite(item.grams) && item.grams > 0) {
    if (typeof item.gramsPerPiece === "number" && item.gramsPerPiece > 0) {
      return Math.max(1, Math.round(item.grams / item.gramsPerPiece));
    }
  }
  if (typeof item.count === "number" && Number.isFinite(item.count) && item.count > 0) {
    return Math.round(item.count);
  }
  if (typeof item.quantity === "number" && Number.isFinite(item.quantity) && item.quantity > 0) {
    return Math.max(1, Math.round(item.quantity));
  }
  return 1;
}

function classifyDishVisual(name) {
  const s = cleanDishName(name);
  if (!s) return null;
  if (/\b(tea|chai|coffee|black tea|black coffee|cold coffee)\b/.test(s)) return "tea";
  if (/\b(gulab jamun|rasgulla|laddu|ladoo|jalebi|halwa|barfi|peda|sweet)\b/.test(s)) return "sweet";
  if (/\b(boiled egg|anda boiled|omelette|egg bhurji)\b/.test(s) || (/\b(egg|anda)\b/.test(s) && !/\b(curry|biryani|rice|roll|noodles)\b/.test(s))) {
    return "eggs";
  }
  if (/\b(egg curry|anda curry)\b/.test(s)) return "egg_curry";
  if (/\b(chapat+i|roti|phulka|fulka|parath?a|naan|puri|poori|bhatur[ae]|kulcha|bhakri|thepla)\b/.test(s)) {
    return "bread";
  }
  if (/\b(dosa|uttapam|chilla|cheela)\b/.test(s)) return "dosa";
  if (/\b(idli)\b/.test(s)) return "idli";
  if (/\b(samosa|kachori|pakor[ae]|pakoda|vada|bonda|cutlet|fries|tikki)\b/.test(s)) return "snack";
  if (/\b(poha|upma|lemon rice|chitranna)\b/.test(s)) return "poha";
  if (/\b(biryani|pulao|fried rice|tamarind rice|tomato rice|jeera rice)\b/.test(s)) return "biryani";
  if (/\b(rice|chawal|khichdi|pongal|daliya|dalia)\b/.test(s)) return "rice";
  if (/\b(curd|dahi|raita|yogurt|kheer|custard|milk|lassi|buttermilk|chaas)\b/.test(s)) return "curd";
  if (/\b(dal makhani|kaali dal|black dal)\b/.test(s)) return "rajma";
  if (/\b(dal|daal|sambh?ar|kadhi|rasam)\b/.test(s)) return "dal";
  if (/\b(rajma|kidney bean)\b/.test(s)) return "rajma";
  if (/\b(chole|chhole|chana|kabuli|kala chana)\b/.test(s)) return "chole";
  if (/\b(chicken|murgh|fish|mutton|keema)\b/.test(s)) return "chicken_curry";
  if (/\b(palak paneer|saag paneer)\b/.test(s)) return "palak_paneer";
  if (/\b(paneer|makhani|butter masala|kofta|korma)\b/.test(s)) return "paneer_gravy";
  if (/\b(palak|bhindi|spinach|green|sab[zj]i|gobi|cabbage|lauki|mix veg|mixed veg|beans|matar|baingan|aloo|poriyal|salad)\b/.test(s)) {
    return "green_sabzi";
  }
  if (/\b(banana|kela|apple|seb|fruit)\b/.test(s)) return "fruit";
  return "default_curry";
}

function assignItemsToWells(items) {
  const valid = (Array.isArray(items) ? items : [])
    .map((item) => {
      const name = getItemName(item);
      const kind = classifyDishVisual(name);
      if (!name || !kind) return null;
      return { item, name, kind, count: getItemCount(item) };
    })
    .filter(Boolean);

  const assigned = {
    katori1: null,
    katori2: null,
    katori3: null,
    lowerLeft: null,
    mainPlate: null
  };

  const katoriSlots = ["katori1", "katori2", "katori3"];
  const bigSlots = ["mainPlate", "lowerLeft"];

  const staples = [];
  const sides = [];

  for (const entry of valid) {
    if (["bread", "rice", "biryani", "poha", "dosa", "idli", "snack"].includes(entry.kind)) {
      staples.push(entry);
    } else {
      sides.push(entry);
    }
  }

  // Place primary bread/staple on large mainPlate, second staple in lowerLeft
  for (const entry of staples) {
    const target = bigSlots.find((slot) => !assigned[slot]) || katoriSlots.find((slot) => !assigned[slot]);
    if (target) assigned[target] = entry;
  }

  // Place curries/dal/curd/eggs in the 3 upper katori wells first, then lowerLeft, then mainPlate
  const sideOrder = ["katori1", "katori2", "katori3", "lowerLeft", "mainPlate"];
  for (const entry of sides) {
    const target = sideOrder.find((slot) => !assigned[slot]);
    if (target) assigned[target] = entry;
  }

  return assigned;
}

function FoodArtwork({ entry, well }) {
  if (!entry) return null;
  const { kind, count } = entry;
  const { cx, cy, shape } = well;
  const isLarge = shape === "rect";
  const r = isLarge ? Math.min(well.width, well.height) * 0.44 : well.r - 2;

  switch (kind) {
    case "bread": {
      const stack = Math.min(4, Math.max(1, count));
      const baseRx = isLarge ? 48 : 31;
      const baseRy = isLarge ? 35 : 24;
      const layers = Array.from({ length: stack }, (_, idx) => ({
        ox: (idx - (stack - 1) / 2) * (isLarge ? 10 : 5),
        oy: -(idx - (stack - 1) / 2) * (isLarge ? 5 : 4)
      }));
      return (
        <g>
          <ellipse cx={cx + 2} cy={cy + 8} rx={baseRx + 6} ry={baseRy + 2} fill="rgba(0,0,0,0.16)" />
          {layers.map((l, idx) => {
            const lx = cx + l.ox;
            const ly = cy + l.oy;
            const shade = idx === stack - 1 ? "#E8C37B" : idx % 2 === 0 ? "#D8AE63" : "#E0B96F";
            return (
              <g key={idx}>
                <ellipse cx={lx} cy={ly} rx={baseRx} ry={baseRy} fill={shade} stroke="#A87938" strokeWidth="1.5" />
                {idx === stack - 1 && (
                  <g fill="rgba(120,68,24,0.46)">
                    <ellipse cx={lx - 14} cy={ly - 9} rx="5" ry="2.8" transform={`rotate(-18 ${lx - 14} ${ly - 9})`} />
                    <ellipse cx={lx + 11} cy={ly - 10} rx="4" ry="2.4" transform={`rotate(22 ${lx + 11} ${ly - 10})`} />
                    <ellipse cx={lx + 15} cy={ly + 6} rx="6" ry="3" transform={`rotate(-10 ${lx + 15} ${ly + 6})`} />
                    <ellipse cx={lx - 6} cy={ly + 10} rx="4.5" ry="2.2" transform={`rotate(14 ${lx - 6} ${ly + 10})`} />
                    <ellipse cx={lx - 20} cy={ly + 3} rx="3.2" ry="1.8" />
                  </g>
                )}
              </g>
            );
          })}
        </g>
      );
    }

    case "dosa": {
      return (
        <g>
          <ellipse cx={cx} cy={cy + 7} rx={r + 8} ry={r * 0.56} fill="rgba(0,0,0,0.14)" />
          <path
            d={`M ${cx - r - 6} ${cy + 14} Q ${cx} ${cy - r * 0.85} ${cx + r + 8} ${cy + 8} L ${cx + r - 4} ${cy + 24} Q ${cx} ${cy - 4} ${cx - r + 4} ${cy + 24} Z`}
            fill="#D89A44"
            stroke="#9E6520"
            strokeWidth="1.6"
          />
          <ellipse cx={cx - 8} cy={cy - 4} rx="8" ry="3" fill="rgba(122,66,18,0.4)" />
          <ellipse cx={cx + 12} cy={cy + 1} rx="6" ry="2.5" fill="rgba(122,66,18,0.35)" />
        </g>
      );
    }

    case "idli": {
      const pcs = Math.min(3, Math.max(1, count));
      const positions =
        pcs === 1
          ? [{ x: cx, y: cy }]
          : pcs === 2
            ? [{ x: cx - 18, y: cy + 3 }, { x: cx + 18, y: cy - 3 }]
            : [{ x: cx - 22, y: cy + 8 }, { x: cx + 22, y: cy + 6 }, { x: cx, y: cy - 12 }];
      return (
        <g>
          {positions.map((p, idx) => (
            <g key={idx}>
              <ellipse cx={p.x + 1} cy={p.y + 4} rx="18" ry="15" fill="rgba(0,0,0,0.12)" />
              <ellipse cx={p.x} cy={p.y} rx="18" ry="15" fill="#F9F7F0" stroke="#DDD8CA" strokeWidth="1.2" />
              <ellipse cx={p.x - 4} cy={p.y - 4} rx="7" ry="4" fill="#FFFFFF" opacity="0.7" />
            </g>
          ))}
        </g>
      );
    }

    case "rice": {
      return (
        <g>
          <ellipse cx={cx} cy={cy + 6} rx={r + (isLarge ? 14 : 2)} ry={r * 0.8} fill="#E4DFCE" />
          <ellipse cx={cx} cy={cy} rx={r + (isLarge ? 10 : 0)} ry={r * 0.74} fill="#F8F6EE" />
          <g fill="#FFFFFF" opacity="0.88">
            <ellipse cx={cx - 14} cy={cy - 8} rx="5" ry="2.2" transform={`rotate(-20 ${cx - 14} ${cy - 8})`} />
            <ellipse cx={cx + 8} cy={cy - 10} rx="5.5" ry="2.2" transform={`rotate(24 ${cx + 8} ${cy - 10})`} />
            <ellipse cx={cx + 14} cy={cy + 6} rx="5" ry="2" transform={`rotate(-12 ${cx + 14} ${cy + 6})`} />
            <ellipse cx={cx - 12} cy={cy + 9} rx="5" ry="2" transform={`rotate(18 ${cx - 12} ${cy + 9})`} />
            <ellipse cx={cx + 1} cy={cy - 1} rx="4.5" ry="2" />
            <ellipse cx={cx - 2} cy={cy - 14} rx="4" ry="1.8" transform={`rotate(8 ${cx - 2} ${cy - 14})`} />
          </g>
          <g fill="#DBD5C2">
            <ellipse cx={cx + 4} cy={cy + 12} rx="4" ry="1.8" />
            <ellipse cx={cx - 18} cy={cy + 1} rx="3.8" ry="1.8" />
            <ellipse cx={cx + 18} cy={cy - 3} rx="3.8" ry="1.8" />
          </g>
        </g>
      );
    }

    case "biryani": {
      return (
        <g>
          <ellipse cx={cx} cy={cy + 5} rx={r + (isLarge ? 14 : 2)} ry={r * 0.8} fill="#DFC384" />
          <ellipse cx={cx} cy={cy} rx={r + (isLarge ? 10 : 0)} ry={r * 0.74} fill="#F2DFB6" />
          <g fill="#FFFFFF" opacity="0.85">
            <ellipse cx={cx - 12} cy={cy - 8} rx="5" ry="2.1" transform={`rotate(-15 ${cx - 12} ${cy - 8})`} />
            <ellipse cx={cx + 10} cy={cy + 7} rx="5" ry="2.1" transform={`rotate(14 ${cx + 10} ${cy + 7})`} />
          </g>
          <g fill="#C97C28" opacity="0.72">
            <ellipse cx={cx + 9} cy={cy - 7} rx="6" ry="2.5" transform={`rotate(20 ${cx + 9} ${cy - 7})`} />
            <ellipse cx={cx - 9} cy={cy + 9} rx="5.5" ry="2.4" transform={`rotate(-18 ${cx - 9} ${cy + 9})`} />
          </g>
          <circle cx={cx - 2} cy={cy - 2} r="2.2" fill="#4A7A33" />
          <circle cx={cx + 14} cy={cy - 1} r="1.8" fill="#4A7A33" />
          <circle cx={cx - 16} cy={cy + 2} r="1.8" fill="#7C441E" />
        </g>
      );
    }

    case "poha": {
      return (
        <g>
          <ellipse cx={cx} cy={cy + 5} rx={r + (isLarge ? 12 : 1)} ry={r * 0.78} fill="#D6AD20" />
          <ellipse cx={cx} cy={cy} rx={r + (isLarge ? 9 : 0)} ry={r * 0.72} fill="#EFC93D" />
          <g fill="#F8DC68" opacity="0.85">
            <ellipse cx={cx - 10} cy={cy - 7} rx="6" ry="2.8" />
            <ellipse cx={cx + 11} cy={cy + 4} rx="5.5" ry="2.5" />
          </g>
          <g fill="#3E2A1A">
            <circle cx={cx - 12} cy={cy + 6} r="1.7" />
            <circle cx={cx + 4} cy={cy - 10} r="1.7" />
            <circle cx={cx + 15} cy={cy - 3} r="1.5" />
            <circle cx={cx - 3} cy={cy + 12} r="1.6" />
          </g>
          <g fill="#3D7A32">
            <circle cx={cx + 2} cy={cy + 1} r="2.4" />
            <circle cx={cx - 14} cy={cy - 3} r="2" />
            <circle cx={cx + 11} cy={cy + 10} r="2" />
          </g>
          <ellipse cx={cx + 6} cy={cy - 3} rx="4" ry="2.6" fill="#A06732" />
          <ellipse cx={cx - 6} cy={cy - 9} rx="3.8" ry="2.4" fill="#A06732" />
        </g>
      );
    }

    case "curd": {
      return (
        <g>
          <circle cx={cx} cy={cy} r={isLarge ? r + 6 : r} fill="#F7F7F2" />
          <circle cx={cx} cy={cy} r={isLarge ? r - 6 : r - 6} fill="none" stroke="#E8E8DF" strokeWidth="2.5" />
          <ellipse cx={cx - 9} cy={cy - 10} rx={isLarge ? 18 : 11} ry={isLarge ? 8 : 5} fill="#FFFFFF" opacity="0.9" transform={`rotate(-25 ${cx - 9} ${cy - 10})`} />
        </g>
      );
    }

    case "dal": {
      return (
        <g>
          <circle cx={cx} cy={cy} r={isLarge ? r + 6 : r} fill="#E6B422" />
          <circle cx={cx} cy={cy} r={isLarge ? r - 2 : r - 5} fill="#ECB929" />
          <path
            d={`M ${cx - 14} ${cy - 6} Q ${cx} ${cy - 18} ${cx + 14} ${cy - 3} T ${cx - 6} ${cy + 14}`}
            fill="none"
            stroke="#C94E18"
            strokeWidth="3"
            strokeLinecap="round"
            opacity="0.78"
          />
          <g fill="#4F2A0C" opacity="0.7">
            <circle cx={cx - 10} cy={cy + 5} r="1.4" />
            <circle cx={cx + 8} cy={cy - 9} r="1.3" />
            <circle cx={cx + 11} cy={cy + 8} r="1.4" />
          </g>
          <circle cx={cx - 2} cy={cy - 1} r="2.2" fill="#3F7A2E" />
          <circle cx={cx + 6} cy={cy + 4} r="1.8" fill="#3F7A2E" />
        </g>
      );
    }

    case "paneer_gravy": {
      return (
        <g>
          <circle cx={cx} cy={cy} r={isLarge ? r + 6 : r} fill="#C9521A" />
          <path
            d={`M ${cx - 16} ${cy - 4} Q ${cx - 2} ${cy - 16} ${cx + 15} ${cy - 2}`}
            fill="none"
            stroke="#F4DAC2"
            strokeWidth="2.5"
            strokeLinecap="round"
            opacity="0.75"
          />
          <rect x={cx - 16} y={cy - 10} width="12" height="10" rx="2" fill="#F8F2E6" stroke="#DFC7A8" strokeWidth="1" transform={`rotate(-12 ${cx - 10} ${cy - 5})`} />
          <rect x={cx + 2} y={cy - 13} width="12" height="10" rx="2" fill="#F8F2E6" stroke="#DFC7A8" strokeWidth="1" transform={`rotate(14 ${cx + 8} ${cy - 8})`} />
          <rect x={cx - 6} y={cy + 4} width="13" height="10" rx="2" fill="#F8F2E6" stroke="#DFC7A8" strokeWidth="1" transform={`rotate(6 ${cx} ${cy + 9})`} />
          <circle cx={cx + 13} cy={cy + 8} r="2" fill="#3F7A2E" />
        </g>
      );
    }

    case "palak_paneer": {
      return (
        <g>
          <circle cx={cx} cy={cy} r={isLarge ? r + 6 : r} fill="#3F6E2A" />
          <rect x={cx - 16} y={cy - 9} width="12" height="10" rx="2" fill="#F8F2E6" stroke="#D7D2C0" strokeWidth="1" transform={`rotate(-10 ${cx - 10} ${cy - 4})`} />
          <rect x={cx + 3} y={cy - 12} width="11" height="10" rx="2" fill="#F8F2E6" stroke="#D7D2C0" strokeWidth="1" transform={`rotate(15 ${cx + 8} ${cy - 7})`} />
          <rect x={cx - 5} y={cy + 5} width="12" height="10" rx="2" fill="#F8F2E6" stroke="#D7D2C0" strokeWidth="1" />
        </g>
      );
    }

    case "egg_curry": {
      return (
        <g>
          <circle cx={cx} cy={cy} r={isLarge ? r + 6 : r} fill="#C9521A" />
          <g transform={`translate(${cx - 11}, ${cy - 4}) rotate(-16)`}>
            <ellipse rx="10" ry="12" fill="#FBFBF6" stroke="#E0DDD1" strokeWidth="1" />
            <circle cx="0" cy="1" r="5" fill="#F2B429" />
          </g>
          <g transform={`translate(${cx + 12}, ${cy + 5}) rotate(18)`}>
            <ellipse rx="10" ry="12" fill="#FBFBF6" stroke="#E0DDD1" strokeWidth="1" />
            <circle cx="0" cy="1" r="5" fill="#F2B429" />
          </g>
        </g>
      );
    }

    case "chicken_curry": {
      return (
        <g>
          <circle cx={cx} cy={cy} r={isLarge ? r + 6 : r} fill="#A83E16" />
          <ellipse cx={cx - 9} cy={cy - 6} rx="10" ry="7" fill="#D48458" stroke="#7E2B0C" strokeWidth="1" transform={`rotate(-18 ${cx - 9} ${cy - 6})`} />
          <ellipse cx={cx + 9} cy={cy + 4} rx="11" ry="7" fill="#CC794C" stroke="#7E2B0C" strokeWidth="1" transform={`rotate(14 ${cx + 9} ${cy + 4})`} />
          <circle cx={cx + 8} cy={cy - 10} r="2.2" fill="#467A30" />
        </g>
      );
    }

    case "rajma":
    case "chole": {
      const base = kind === "rajma" ? "#8B3B24" : "#A66A2E";
      const bean = kind === "rajma" ? "#612111" : "#D49B4E";
      return (
        <g>
          <circle cx={cx} cy={cy} r={isLarge ? r + 6 : r} fill={base} />
          <g fill={bean}>
            <ellipse cx={cx - 12} cy={cy - 7} rx="6" ry="4" transform={`rotate(-25 ${cx - 12} ${cy - 7})`} />
            <ellipse cx={cx + 6} cy={cy - 11} rx="6" ry="4" transform={`rotate(18 ${cx + 6} ${cy - 11})`} />
            <ellipse cx={cx + 12} cy={cy + 4} rx="6" ry="4" transform={`rotate(-15 ${cx + 12} ${cy + 4})`} />
            <ellipse cx={cx - 4} cy={cy + 8} rx="6" ry="4" transform={`rotate(22 ${cx - 4} ${cy + 8})`} />
            <ellipse cx={cx - 16} cy={cy + 9} rx="5.5" ry="3.8" />
            <ellipse cx={cx + 1} cy={cy - 1} rx="5.5" ry="3.8" />
          </g>
          <circle cx={cx + 4} cy={cy + 14} r="2" fill="#4F8A38" />
        </g>
      );
    }

    case "green_sabzi": {
      return (
        <g>
          <circle cx={cx} cy={cy} r={isLarge ? r + 6 : r} fill="#4C7A34" />
          <g fill="#649946">
            <ellipse cx={cx - 10} cy={cy - 6} rx="9" ry="5" transform={`rotate(-22 ${cx - 10} ${cy - 6})`} />
            <ellipse cx={cx + 11} cy={cy + 5} rx="9" ry="5" transform={`rotate(15 ${cx + 11} ${cy + 5})`} />
            <ellipse cx={cx + 3} cy={cy - 12} rx="7" ry="4.5" />
          </g>
          <g fill="#E4A938">
            <rect x={cx - 5} y={cy + 2} width="8" height="7" rx="2" transform={`rotate(18 ${cx - 1} ${cy + 5})`} />
            <rect x={cx + 7} y={cy - 8} width="7" height="6" rx="2" transform={`rotate(-14 ${cx + 10} ${cy - 5})`} />
          </g>
          <circle cx={cx - 14} cy={cy + 7} r="3.5" fill="#D14A28" />
        </g>
      );
    }

    case "eggs": {
      const pcs = Math.min(3, Math.max(1, count));
      const positions =
        pcs === 1
          ? [{ x: cx, y: cy, rot: -10 }]
          : pcs === 2
            ? [{ x: cx - 13, y: cy + 2, rot: -18 }, { x: cx + 13, y: cy - 2, rot: 16 }]
            : [
                { x: cx - 14, y: cy + 9, rot: -20 },
                { x: cx + 14, y: cy + 8, rot: 18 },
                { x: cx, y: cy - 12, rot: 4 }
              ];
      return (
        <g>
          {positions.map((p, idx) => (
            <g key={idx} transform={`translate(${p.x}, ${p.y}) rotate(${p.rot})`}>
              <ellipse cx="1" cy="3" rx="12" ry="15" fill="rgba(0,0,0,0.14)" />
              <ellipse rx="12" ry="15" fill="#FBFBF6" stroke="#DDDACD" strokeWidth="1.2" />
              <ellipse cx="-4" cy="-5" rx="3.5" ry="5" fill="#FFFFFF" opacity="0.85" />
            </g>
          ))}
        </g>
      );
    }

    case "tea": {
      return (
        <g>
          <circle cx={cx} cy={cy} r="28" fill="#EFECE4" stroke="#C6C0B4" strokeWidth="2.5" />
          <circle cx={cx} cy={cy} r="23" fill="#B6713C" />
          <ellipse cx={cx - 6} cy={cy - 6} rx="8" ry="4" fill="#D8A074" opacity="0.6" transform={`rotate(-25 ${cx - 6} ${cy - 6})`} />
        </g>
      );
    }

    case "sweet": {
      return (
        <g>
          <circle cx={cx} cy={cy} r={isLarge ? r + 2 : r - 2} fill="#D9A86A" opacity="0.35" />
          <circle cx={cx - 10} cy={cy + 3} r="13" fill="#6E351A" />
          <circle cx={cx + 11} cy={cy - 4} r="13" fill="#7D3E20" />
          <circle cx={cx - 14} cy={cy - 2} r="3.2" fill="#B87654" opacity="0.7" />
          <circle cx={cx + 7} cy={cy - 9} r="3.2" fill="#B87654" opacity="0.7" />
        </g>
      );
    }

    case "snack": {
      return (
        <g>
          <path
            d={`M ${cx - 22} ${cy + 14} L ${cx} ${cy - 18} L ${cx + 22} ${cy + 14} Z`}
            fill="#D4953A"
            stroke="#945F1C"
            strokeWidth="1.6"
            strokeLinejoin="round"
          />
          <circle cx={cx - 4} cy={cy + 2} r="2.2" fill="#A66E24" opacity="0.6" />
          <circle cx={cx + 6} cy={cy + 6} r="1.8" fill="#A66E24" opacity="0.6" />
        </g>
      );
    }

    case "fruit": {
      return (
        <g>
          <circle cx={cx - 10} cy={cy + 4} r="12" fill="#F4E29B" stroke="#E0BE4A" strokeWidth="2.5" />
          <circle cx={cx + 10} cy={cy - 3} r="12" fill="#F4E29B" stroke="#E0BE4A" strokeWidth="2.5" />
          <circle cx={cx - 10} cy={cy + 4} r="2" fill="#C9A84C" />
          <circle cx={cx + 10} cy={cy - 3} r="2" fill="#C9A84C" />
        </g>
      );
    }

    case "default_curry":
    default: {
      return (
        <g>
          <circle cx={cx} cy={cy} r={isLarge ? r + 6 : r} fill="#D48F2A" />
          <ellipse cx={cx - 8} cy={cy - 8} rx="12" ry="6" fill="#E6AD54" opacity="0.55" transform={`rotate(-20 ${cx - 8} ${cy - 8})`} />
          <circle cx={cx + 7} cy={cy + 5} r="2.2" fill="#467A30" />
          <circle cx={cx - 6} cy={cy + 8} r="1.8" fill="#9E3B16" />
        </g>
      );
    }
  }
}

function isWellHighlighted(entry, highlightedDishName) {
  if (!entry || !highlightedDishName) return false;
  const target = cleanDishName(highlightedDishName);
  const name = cleanDishName(entry.name);
  if (!target || !name) return false;
  return name === target || name.includes(target) || target.includes(name);
}

/**
 * Tactile brushed stainless-steel Indian hostel mess thali SVG illustration.
 * @param {{
 *   items?: Array<object>,
 *   highlightedDishName?: string,
 *   size?: "full" | "compact" | "mini",
 *   className?: string
 * }} props
 */
export default function SteelThali({
  items = [],
  highlightedDishName = "",
  size = "full",
  className = ""
}) {
  const uid = useId().replace(/:/g, "");
  const assigned = useMemo(() => assignItemsToWells(items), [items]);
  const wellList = Object.values(WELLS);

  const labelText =
    items.length > 0
      ? `Steel thali with ${items.map(getItemName).filter(Boolean).join(", ")}`
      : "Empty steel thali";

  return (
    <div className={`steel-thali steel-thali--${size} ${className}`.trim()}>
      <svg
        viewBox="0 0 360 270"
        role="img"
        aria-label={labelText}
        className="steel-thali__svg"
      >
        <defs>
          <linearGradient id={`${uid}-tray-outer`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#EFF2F5" />
            <stop offset="28%" stopColor="#C9D0D7" />
            <stop offset="56%" stopColor="#E4E8EC" />
            <stop offset="82%" stopColor="#AAB2BA" />
            <stop offset="100%" stopColor="#CFD6DC" />
          </linearGradient>

          <linearGradient id={`${uid}-tray-inner`} x1="12%" y1="0%" x2="88%" y2="100%">
            <stop offset="0%" stopColor="#D6DCE2" />
            <stop offset="45%" stopColor="#BCC4CC" />
            <stop offset="100%" stopColor="#A9B1B9" />
          </linearGradient>

          <linearGradient id={`${uid}-well-metal`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#A2AAB2" />
            <stop offset="35%" stopColor="#C9D0D7" />
            <stop offset="72%" stopColor="#DFE4E9" />
            <stop offset="100%" stopColor="#BCC4CC" />
          </linearGradient>

          <filter id={`${uid}-shadow`} x="-6%" y="-8%" width="112%" height="120%">
            <feDropShadow dx="0" dy="8" stdDeviation="8" floodColor="#182028" floodOpacity="0.22" />
          </filter>

          {wellList.map((w) =>
            w.shape === "circle" ? (
              <clipPath key={w.id} id={`${uid}-clip-${w.id}`}>
                <circle cx={w.cx} cy={w.cy} r={w.r - 2} />
              </clipPath>
            ) : (
              <clipPath key={w.id} id={`${uid}-clip-${w.id}`}>
                <rect
                  x={w.x + 2}
                  y={w.y + 2}
                  width={w.width - 4}
                  height={w.height - 4}
                  rx={w.rx - 2}
                />
              </clipPath>
            )
          )}
        </defs>

        {/* Outer brushed steel tray */}
        <rect
          x="8"
          y="8"
          width="344"
          height="254"
          rx="30"
          fill={`url(#${uid}-tray-outer)`}
          stroke="#8D969F"
          strokeWidth="2"
          filter={`url(#${uid}-shadow)`}
        />

        {/* Metallic rim highlight */}
        <rect
          x="12"
          y="12"
          width="336"
          height="246"
          rx="26"
          fill="none"
          stroke="#FFFFFF"
          strokeWidth="1.4"
          opacity="0.65"
        />

        {/* Recessed inner tray bed */}
        <rect
          x="18"
          y="18"
          width="324"
          height="234"
          rx="22"
          fill={`url(#${uid}-tray-inner)`}
          stroke="#8D969F"
          strokeWidth="1.2"
        />

        {/* Subtle brushed steel diagonal sheen */}
        <path
          d="M 28 220 L 245 18 L 295 18 L 78 252 L 28 252 Z"
          fill="#FFFFFF"
          opacity="0.09"
        />

        {/* Wells & contents */}
        {wellList.map((w) => {
          const entry = assigned[w.id];
          const highlighted = isWellHighlighted(entry, highlightedDishName);

          return (
            <g key={w.id}>
              {/* Recessed well surface */}
              {w.shape === "circle" ? (
                <>
                  <circle
                    cx={w.cx}
                    cy={w.cy}
                    r={w.r}
                    fill={`url(#${uid}-well-metal)`}
                    stroke="#7D8690"
                    strokeWidth="1.6"
                  />
                  <circle
                    cx={w.cx}
                    cy={w.cy}
                    r={w.r - 3}
                    fill="none"
                    stroke="#FFFFFF"
                    strokeWidth="1"
                    opacity="0.45"
                  />
                </>
              ) : (
                <>
                  <rect
                    x={w.x}
                    y={w.y}
                    width={w.width}
                    height={w.height}
                    rx={w.rx}
                    fill={`url(#${uid}-well-metal)`}
                    stroke="#7D8690"
                    strokeWidth="1.6"
                  />
                  <rect
                    x={w.x + 3}
                    y={w.y + 3}
                    width={w.width - 6}
                    height={w.height - 6}
                    rx={w.rx - 2}
                    fill="none"
                    stroke="#FFFFFF"
                    strokeWidth="1"
                    opacity="0.45"
                  />
                </>
              )}

              {/* Clipped food artwork */}
              {entry && (
                <g clipPath={`url(#${uid}-clip-${w.id})`}>
                  <FoodArtwork entry={entry} well={w} />
                </g>
              )}

              {/* Signature yellow highlight ring for Next Best Bite */}
              {highlighted &&
                (w.shape === "circle" ? (
                  <circle
                    cx={w.cx}
                    cy={w.cy}
                    r={w.r + 2}
                    fill="none"
                    stroke="#F6DC43"
                    strokeWidth="7"
                    className="steel-thali__highlight"
                  />
                ) : (
                  <rect
                    x={w.x - 2}
                    y={w.y - 2}
                    width={w.width + 4}
                    height={w.height + 4}
                    rx={w.rx + 2}
                    fill="none"
                    stroke="#F6DC43"
                    strokeWidth="7"
                    className="steel-thali__highlight"
                  />
                ))}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
