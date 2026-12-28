export const MUSCLE_GROUPS = [
  "Chest",
  "Back",
  "Legs",
  "Shoulders",
  "Arms",
  "Core",
  "Cardio"
];

export const EXERCISE_LIBRARY = [
  // Chest (7)
  {
    id: "pushup",
    name: "Push-ups",
    muscleGroup: "Chest",
    equipment: "bodyweight",
    met: 4.5,
    isCameraCoached: true,
    cameraExerciseKey: "pushup",
    defaultSets: 3,
    defaultReps: 12,
    instructions: "Keep your body in a straight line from shoulders to ankles, lower chest until elbows reach 90 degrees, then press back up."
  },
  {
    id: "barbell_bench_press",
    name: "Barbell Bench Press",
    muscleGroup: "Chest",
    equipment: "barbell",
    met: 5.0,
    isCameraCoached: false,
    cameraExerciseKey: null,
    defaultSets: 3,
    defaultReps: 10,
    instructions: "Plant feet flat, lower the bar smoothly to mid-chest with elbows tucked slightly, and press up to lockout."
  },
  {
    id: "dumbbell_bench_press",
    name: "Dumbbell Bench Press",
    muscleGroup: "Chest",
    equipment: "dumbbells",
    met: 4.8,
    isCameraCoached: false,
    cameraExerciseKey: null,
    defaultSets: 3,
    defaultReps: 10,
    instructions: "Lower dumbbells with control to chest level on a flat bench, then drive them up smoothly."
  },
  {
    id: "incline_dumbbell_press",
    name: "Incline Dumbbell Press",
    muscleGroup: "Chest",
    equipment: "dumbbells",
    met: 4.8,
    isCameraCoached: false,
    cameraExerciseKey: null,
    defaultSets: 3,
    defaultReps: 10,
    instructions: "Set bench to a moderate incline, press dumbbells over upper chest without locking shoulders forward."
  },
  {
    id: "dumbbell_fly",
    name: "Dumbbell Chest Fly",
    muscleGroup: "Chest",
    equipment: "dumbbells",
    met: 3.8,
    isCameraCoached: false,
    cameraExerciseKey: null,
    defaultSets: 3,
    defaultReps: 12,
    instructions: "Keep a soft bend in your elbows, open arms wide until you feel a chest stretch, then squeeze back together."
  },
  {
    id: "cable_chest_fly",
    name: "Cable Chest Fly",
    muscleGroup: "Chest",
    equipment: "cables",
    met: 4.0,
    isCameraCoached: false,
    cameraExerciseKey: null,
    defaultSets: 3,
    defaultReps: 12,
    instructions: "Step forward with a staggered stance and bring cable handles together in front of your chest in a wide arc."
  },
  {
    id: "chest_dip",
    name: "Chest Dips",
    muscleGroup: "Chest",
    equipment: "bodyweight",
    met: 5.5,
    isCameraCoached: false,
    cameraExerciseKey: null,
    defaultSets: 3,
    defaultReps: 10,
    instructions: "Lean torso slightly forward on parallel bars, lower until elbows reach 90 degrees, then press back up."
  },

  // Back (7)
  {
    id: "pullup",
    name: "Pull-ups",
    muscleGroup: "Back",
    equipment: "bodyweight",
    met: 6.0,
    isCameraCoached: false,
    cameraExerciseKey: null,
    defaultSets: 3,
    defaultReps: 8,
    instructions: "Hang with an overhand grip, drive elbows down to bring your chin above the bar, and lower under control."
  },
  {
    id: "lat_pulldown",
    name: "Lat Pulldown",
    muscleGroup: "Back",
    equipment: "cables",
    met: 4.2,
    isCameraCoached: false,
    cameraExerciseKey: null,
    defaultSets: 3,
    defaultReps: 10,
    instructions: "Grip slightly wider than shoulders, pull the bar smoothly toward your upper chest, and squeeze shoulder blades."
  },
  {
    id: "barbell_row",
    name: "Barbell Bent-Over Row",
    muscleGroup: "Back",
    equipment: "barbell",
    met: 5.2,
    isCameraCoached: false,
    cameraExerciseKey: null,
    defaultSets: 3,
    defaultReps: 10,
    instructions: "Hinge forward with a flat back, pull the barbell toward your lower ribs, and lower slowly."
  },
  {
    id: "dumbbell_row",
    name: "One-Arm Dumbbell Row",
    muscleGroup: "Back",
    equipment: "dumbbells",
    met: 4.5,
    isCameraCoached: false,
    cameraExerciseKey: null,
    defaultSets: 3,
    defaultReps: 10,
    instructions: "Support one hand on a bench, keep your back flat, and row the dumbbell toward your hip."
  },
  {
    id: "seated_cable_row",
    name: "Seated Cable Row",
    muscleGroup: "Back",
    equipment: "cables",
    met: 4.2,
    isCameraCoached: false,
    cameraExerciseKey: null,
    defaultSets: 3,
    defaultReps: 12,
    instructions: "Sit tall, pull the handle toward your midsection while squeezing shoulder blades together, and extend smoothly."
  },
  {
    id: "deadlift",
    name: "Barbell Deadlift",
    muscleGroup: "Back",
    equipment: "barbell",
    met: 6.0,
    isCameraCoached: false,
    cameraExerciseKey: null,
    defaultSets: 3,
    defaultReps: 6,
    instructions: "Brace your core, keep the bar close to your shins, drive through your heels, and stand tall with a neutral spine."
  },
  {
    id: "inverted_row",
    name: "Inverted Row",
    muscleGroup: "Back",
    equipment: "bodyweight",
    met: 4.2,
    isCameraCoached: false,
    cameraExerciseKey: null,
    defaultSets: 3,
    defaultReps: 12,
    instructions: "Hang beneath a low bar with body straight and pull your chest up toward the bar."
  },

  // Legs (9)
  {
    id: "squat",
    name: "Squats",
    muscleGroup: "Legs",
    equipment: "bodyweight",
    met: 5.0,
    isCameraCoached: true,
    cameraExerciseKey: "squat",
    defaultSets: 3,
    defaultReps: 15,
    instructions: "Stand shoulder-width apart, sit hips back and down until thighs reach near parallel, keep chest proud, and stand back up."
  },
  {
    id: "lunge",
    name: "Lunges",
    muscleGroup: "Legs",
    equipment: "bodyweight",
    met: 4.5,
    isCameraCoached: true,
    cameraExerciseKey: "lunge",
    defaultSets: 3,
    defaultReps: 12,
    instructions: "Step forward, lower hips until both knees bend to about 90 degrees with torso upright, and push back to standing."
  },
  {
    id: "goblet_squat",
    name: "Goblet Squat",
    muscleGroup: "Legs",
    equipment: "dumbbells",
    met: 5.2,
    isCameraCoached: false,
    cameraExerciseKey: null,
    defaultSets: 3,
    defaultReps: 12,
    instructions: "Hold one dumbbell close to your chest, keep elbows tucked, squat deep with a tall chest, and drive up."
  },
  {
    id: "barbell_back_squat",
    name: "Barbell Back Squat",
    muscleGroup: "Legs",
    equipment: "barbell",
    met: 6.0,
    isCameraCoached: false,
    cameraExerciseKey: null,
    defaultSets: 3,
    defaultReps: 8,
    instructions: "Rest bar securely across upper back, brace core, descend under control, and drive up through midfoot."
  },
  {
    id: "romanian_deadlift",
    name: "Romanian Deadlift",
    muscleGroup: "Legs",
    equipment: "dumbbells",
    met: 4.8,
    isCameraCoached: false,
    cameraExerciseKey: null,
    defaultSets: 3,
    defaultReps: 10,
    instructions: "With a slight knee bend, hinge hips back while gliding weights along legs until hamstrings stretch, then stand up."
  },
  {
    id: "leg_press",
    name: "Leg Press",
    muscleGroup: "Legs",
    equipment: "machines",
    met: 4.8,
    isCameraCoached: false,
    cameraExerciseKey: null,
    defaultSets: 3,
    defaultReps: 12,
    instructions: "Place feet shoulder-width on the sled, lower until knees reach roughly 90 degrees, and press without locking out."
  },
  {
    id: "leg_curl",
    name: "Hamstring Leg Curl",
    muscleGroup: "Legs",
    equipment: "machines",
    met: 3.5,
    isCameraCoached: false,
    cameraExerciseKey: null,
    defaultSets: 3,
    defaultReps: 12,
    instructions: "Align knees with the pivot point, curl the pad smoothly toward glutes, and return slowly."
  },
  {
    id: "leg_extension",
    name: "Leg Extension",
    muscleGroup: "Legs",
    equipment: "machines",
    met: 3.5,
    isCameraCoached: false,
    cameraExerciseKey: null,
    defaultSets: 3,
    defaultReps: 12,
    instructions: "Sit firmly back in the seat, extend legs smoothly to straight, pause briefly, and lower with control."
  },
  {
    id: "calf_raise",
    name: "Standing Calf Raise",
    muscleGroup: "Legs",
    equipment: "bodyweight",
    met: 3.2,
    isCameraCoached: false,
    cameraExerciseKey: null,
    defaultSets: 3,
    defaultReps: 15,
    instructions: "Rise tall onto the balls of your feet, pause for a second at the top, and lower heels slowly."
  },

  // Shoulders (7)
  {
    id: "shoulder_press",
    name: "Shoulder Press",
    muscleGroup: "Shoulders",
    equipment: "dumbbells",
    met: 4.0,
    isCameraCoached: true,
    cameraExerciseKey: "shoulder_press",
    defaultSets: 3,
    defaultReps: 10,
    instructions: "Start with dumbbells at shoulder height, brace core, press both arms evenly overhead to lockout, and lower under control."
  },
  {
    id: "overhead_barbell_press",
    name: "Overhead Barbell Press",
    muscleGroup: "Shoulders",
    equipment: "barbell",
    met: 4.8,
    isCameraCoached: false,
    cameraExerciseKey: null,
    defaultSets: 3,
    defaultReps: 8,
    instructions: "Stand tall, press the barbell straight overhead keeping ribs down, and lower back to upper chest."
  },
  {
    id: "lateral_raise",
    name: "Dumbbell Lateral Raise",
    muscleGroup: "Shoulders",
    equipment: "dumbbells",
    met: 3.5,
    isCameraCoached: false,
    cameraExerciseKey: null,
    defaultSets: 3,
    defaultReps: 15,
    instructions: "With slight elbow bend, lift dumbbells out to the sides until arms are parallel to the floor, then lower slowly."
  },
  {
    id: "front_raise",
    name: "Dumbbell Front Raise",
    muscleGroup: "Shoulders",
    equipment: "dumbbells",
    met: 3.5,
    isCameraCoached: false,
    cameraExerciseKey: null,
    defaultSets: 3,
    defaultReps: 12,
    instructions: "Raise dumbbells straight in front of you up to shoulder height without swinging your torso."
  },
  {
    id: "rear_delt_fly",
    name: "Bent-Over Rear Delt Fly",
    muscleGroup: "Shoulders",
    equipment: "dumbbells",
    met: 3.5,
    isCameraCoached: false,
    cameraExerciseKey: null,
    defaultSets: 3,
    defaultReps: 15,
    instructions: "Hinge forward slightly and raise light dumbbells outward squeezing the backs of your shoulders."
  },
  {
    id: "face_pull",
    name: "Cable Face Pull",
    muscleGroup: "Shoulders",
    equipment: "cables",
    met: 3.8,
    isCameraCoached: false,
    cameraExerciseKey: null,
    defaultSets: 3,
    defaultReps: 15,
    instructions: "Pull the rope handle toward your forehead while driving elbows wide and rotating hands backward."
  },
  {
    id: "pike_pushup",
    name: "Pike Push-ups",
    muscleGroup: "Shoulders",
    equipment: "bodyweight",
    met: 4.5,
    isCameraCoached: false,
    cameraExerciseKey: null,
    defaultSets: 3,
    defaultReps: 10,
    instructions: "Form an inverted V with your hips high, bend elbows to lower your head gently toward the floor, then press back up."
  },

  // Arms (7)
  {
    id: "bicep_curl",
    name: "Bicep Curls",
    muscleGroup: "Arms",
    equipment: "dumbbells",
    met: 3.5,
    isCameraCoached: true,
    cameraExerciseKey: "bicep_curl",
    defaultSets: 3,
    defaultReps: 12,
    instructions: "Keep elbows tucked close to your ribs, curl weights up smoothly without swinging, and extend fully between reps."
  },
  {
    id: "hammer_curl",
    name: "Hammer Curls",
    muscleGroup: "Arms",
    equipment: "dumbbells",
    met: 3.5,
    isCameraCoached: false,
    cameraExerciseKey: null,
    defaultSets: 3,
    defaultReps: 12,
    instructions: "Hold dumbbells with palms facing each other and curl smoothly keeping upper arms still."
  },
  {
    id: "barbell_curl",
    name: "Barbell Curl",
    muscleGroup: "Arms",
    equipment: "barbell",
    met: 3.8,
    isCameraCoached: false,
    cameraExerciseKey: null,
    defaultSets: 3,
    defaultReps: 10,
    instructions: "Stand upright with elbows pinned at your sides, curl the barbell to shoulder level, and lower slowly."
  },
  {
    id: "tricep_pushdown",
    name: "Cable Tricep Pushdown",
    muscleGroup: "Arms",
    equipment: "cables",
    met: 3.5,
    isCameraCoached: false,
    cameraExerciseKey: null,
    defaultSets: 3,
    defaultReps: 12,
    instructions: "Keep elbows close to your torso and extend forearms down until arms are straight."
  },
  {
    id: "tricep_dip",
    name: "Bench Tricep Dips",
    muscleGroup: "Arms",
    equipment: "bodyweight",
    met: 4.2,
    isCameraCoached: false,
    cameraExerciseKey: null,
    defaultSets: 3,
    defaultReps: 12,
    instructions: "Place hands on a bench edge behind you, lower hips straight down until elbows hit 90 degrees, then press up."
  },
  {
    id: "overhead_tricep_extension",
    name: "Overhead Tricep Extension",
    muscleGroup: "Arms",
    equipment: "dumbbells",
    met: 3.5,
    isCameraCoached: false,
    cameraExerciseKey: null,
    defaultSets: 3,
    defaultReps: 12,
    instructions: "Hold a dumbbell overhead with elbows pointed up, lower behind your head, then extend straight upward."
  },
  {
    id: "diamond_pushup",
    name: "Diamond Push-ups",
    muscleGroup: "Arms",
    equipment: "bodyweight",
    met: 4.8,
    isCameraCoached: false,
    cameraExerciseKey: null,
    defaultSets: 3,
    defaultReps: 10,
    instructions: "Place thumbs and index fingers close beneath your chest, lower smoothly, and push back up squeezing triceps."
  },

  // Core (6)
  {
    id: "plank",
    name: "Forearm Plank",
    muscleGroup: "Core",
    equipment: "bodyweight",
    met: 3.8,
    isCameraCoached: false,
    cameraExerciseKey: null,
    defaultSets: 3,
    defaultReps: 45,
    instructions: "Balance on forearms and toes keeping hips level and core braced. Reps represent hold seconds."
  },
  {
    id: "crunch",
    name: "Abdominal Crunches",
    muscleGroup: "Core",
    equipment: "bodyweight",
    met: 3.5,
    isCameraCoached: false,
    cameraExerciseKey: null,
    defaultSets: 3,
    defaultReps: 15,
    instructions: "Lie on your back with knees bent, lift shoulder blades gently off the floor without pulling your neck."
  },
  {
    id: "bicycle_crunch",
    name: "Bicycle Crunches",
    muscleGroup: "Core",
    equipment: "bodyweight",
    met: 4.5,
    isCameraCoached: false,
    cameraExerciseKey: null,
    defaultSets: 3,
    defaultReps: 20,
    instructions: "Alternate bringing opposite elbow toward bent knee in a steady controlled pedaling motion."
  },
  {
    id: "leg_raise",
    name: "Lying Leg Raises",
    muscleGroup: "Core",
    equipment: "bodyweight",
    met: 4.0,
    isCameraCoached: false,
    cameraExerciseKey: null,
    defaultSets: 3,
    defaultReps: 12,
    instructions: "Keep lower back pressed against the floor, lift straight legs upward, and lower slowly."
  },
  {
    id: "russian_twist",
    name: "Russian Twists",
    muscleGroup: "Core",
    equipment: "bodyweight",
    met: 4.0,
    isCameraCoached: false,
    cameraExerciseKey: null,
    defaultSets: 3,
    defaultReps: 20,
    instructions: "Sit with torso leaned slightly back and rotate shoulders smoothly side to side."
  },
  {
    id: "mountain_climber",
    name: "Mountain Climbers",
    muscleGroup: "Core",
    equipment: "bodyweight",
    met: 7.0,
    isCameraCoached: false,
    cameraExerciseKey: null,
    defaultSets: 3,
    defaultReps: 30,
    instructions: "Start in a high plank and drive knees rapidly toward your chest while keeping hips low."
  },

  // Cardio (7)
  {
    id: "brisk_walk",
    name: "Brisk Walking",
    muscleGroup: "Cardio",
    equipment: "cardio",
    met: 4.3,
    isCameraCoached: false,
    cameraExerciseKey: null,
    defaultSets: 1,
    defaultReps: 30,
    instructions: "Walk at a steady, purposeful pace that gently raises your breathing rate."
  },
  {
    id: "jogging",
    name: "Jogging",
    muscleGroup: "Cardio",
    equipment: "cardio",
    met: 7.0,
    isCameraCoached: false,
    cameraExerciseKey: null,
    defaultSets: 1,
    defaultReps: 20,
    instructions: "Maintain an easy conversational jogging pace with relaxed shoulders and soft landings."
  },
  {
    id: "jumping_jacks",
    name: "Jumping Jacks",
    muscleGroup: "Cardio",
    equipment: "bodyweight",
    met: 8.0,
    isCameraCoached: false,
    cameraExerciseKey: null,
    defaultSets: 3,
    defaultReps: 30,
    instructions: "Jump feet outward while raising arms overhead, then return briskly to starting stance."
  },
  {
    id: "burpees",
    name: "Burpees",
    muscleGroup: "Cardio",
    equipment: "bodyweight",
    met: 8.5,
    isCameraCoached: false,
    cameraExerciseKey: null,
    defaultSets: 3,
    defaultReps: 10,
    instructions: "Squat down, kick feet into a plank, step or jump feet back in, and finish with a tall hop."
  },
  {
    id: "treadmill_run",
    name: "Treadmill Run",
    muscleGroup: "Cardio",
    equipment: "cardio",
    met: 8.5,
    isCameraCoached: false,
    cameraExerciseKey: null,
    defaultSets: 1,
    defaultReps: 20,
    instructions: "Warm up for 2 minutes, then run steadily at a manageable speed and light incline."
  },
  {
    id: "cycling",
    name: "Stationary Cycling",
    muscleGroup: "Cardio",
    equipment: "cardio",
    met: 6.8,
    isCameraCoached: false,
    cameraExerciseKey: null,
    defaultSets: 1,
    defaultReps: 25,
    instructions: "Adjust seat height for a slight knee bend at bottom and pedal at moderate resistance."
  },
  {
    id: "jump_rope",
    name: "Jump Rope",
    muscleGroup: "Cardio",
    equipment: "accessories",
    met: 10.0,
    isCameraCoached: false,
    cameraExerciseKey: null,
    defaultSets: 3,
    defaultReps: 60,
    instructions: "Turn the rope with wrists and bounce lightly on the balls of your feet."
  }
];

export const CAMERA_COACHED_EXERCISES = EXERCISE_LIBRARY.filter(
  (exercise) => exercise.isCameraCoached
);

function normalizeKey(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

/**
 * Look up an exercise by exact ID (case-insensitive trimmed).
 * @param {string} id
 * @returns {object | null}
 */
export function findExerciseById(id) {
  if (typeof id !== "string" || !id.trim()) return null;
  const target = id.trim().toLowerCase();
  return EXERCISE_LIBRARY.find((ex) => ex.id === target) || null;
}

/**
 * Look up an exercise by name (case-insensitive exact match, with punctuation-insensitive fallback).
 * @param {string} name
 * @returns {object | null}
 */
export function findExerciseByName(name) {
  if (typeof name !== "string" || !name.trim()) return null;
  const lowered = name.trim().toLowerCase();
  const exact = EXERCISE_LIBRARY.find((ex) => ex.name.toLowerCase() === lowered);
  if (exact) return exact;
  const normalized = normalizeKey(name);
  if (!normalized) return null;
  return EXERCISE_LIBRARY.find((ex) => normalizeKey(ex.name) === normalized) || null;
}

/**
 * Filter exercises by optional search query and muscle group.
 * @param {string} [query]
 * @param {string} [muscleGroup]
 * @returns {Array<object>}
 */
export function searchExercises(query = "", muscleGroup = "") {
  const q = typeof query === "string" ? query.trim().toLowerCase() : "";
  const mg = typeof muscleGroup === "string" ? muscleGroup.trim().toLowerCase() : "";
  const filterByGroup = mg !== "" && mg !== "all";

  return EXERCISE_LIBRARY.filter((ex) => {
    if (filterByGroup && ex.muscleGroup.toLowerCase() !== mg) {
      return false;
    }
    if (!q) return true;
    return (
      ex.name.toLowerCase().includes(q) ||
      ex.muscleGroup.toLowerCase().includes(q) ||
      ex.equipment.toLowerCase().includes(q) ||
      ex.id.toLowerCase().includes(q)
    );
  });
}
