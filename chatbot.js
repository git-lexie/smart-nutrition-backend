const tf = require('@tensorflow/tfjs-node'); // or @tensorflow/tfjs
const use = require('@tensorflow-models/universal-sentence-encoder');
const { foods } = require('./data/foodDatabase');

let model = null;

// Load the AI Model once when server starts
async function loadModel() {
  console.log("Loading AI Model...");
  model = await use.load();
  console.log("AI Model Loaded.");
}

loadModel();

// Helper: Calculate TDEE (Calories needed per day)
const calculateTDEE = (profile) => {
  if (!profile || !profile.weight) return 2000; // Default
  
  // Mifflin-St Jeor Equation
  let bmr = (10 * profile.weight) + (6.25 * profile.height) - (5 * profile.age);
  bmr += profile.gender === 'Male' ? 5 : -161;
  
  // Activity Multiplier (Assuming Moderate for now)
  return Math.round(bmr * 1.55); 
};

async function analyzeFoodList(foodList, userProfile) {
  if (!model) await loadModel();

  let totalMacros = { calories: 0, protein: 0, carbs: 0, fats: 0 };
  let identifiedFoods = [];

  // 1. Analyze each food item using Tensor Similarity
  const dbFoodNames = foods.map(f => f.name);
  const dbEmbeddings = await model.embed(dbFoodNames); // Vectorize DB

  for (const item of foodList) {
    const inputEmbedding = await model.embed([item.name.toLowerCase()]);
    
    // Find closest match in DB
    const similarity = tf.matMul(inputEmbedding, dbEmbeddings, false, true).dataSync();
    const bestMatchIndex = similarity.indexOf(Math.max(...similarity));
    
    const matchedFood = foods[bestMatchIndex];
    const multiplier = item.weight / 100; // Database is per 100g

    totalMacros.calories += matchedFood.calories * multiplier;
    totalMacros.protein += matchedFood.protein * multiplier;
    totalMacros.carbs += matchedFood.carbs * multiplier;
    totalMacros.fats += matchedFood.fat * multiplier;

    identifiedFoods.push(`${item.name} (Matched: ${matchedFood.name})`);
  }

  // Cleanup Tensors
  dbEmbeddings.dispose();

  // 2. Generate Recommendations based on Goal
  const tdee = calculateTDEE(userProfile);
  const goal = userProfile.goal || "Maintain";
  
  let advice = "";
  let activity = "";
  
  if (goal.includes("Loss")) {
    if (totalMacros.calories > (tdee / 3)) { // Assuming 3 meals
      advice = "This meal is high in calories for your cut. Reduce fats next time.";
      activity = "45 mins Steady State Cardio (Zone 2)";
    } else {
      advice = "Great job keeping this meal light. Protein looks good.";
      activity = "Light Walk (10 mins) to aid digestion.";
    }
  } else if (goal.includes("Muscle") || goal.includes("Gain")) {
    if (totalMacros.protein < 30) {
      advice = "Protein is too low for muscle synthesis. Add a shake or eggs.";
      activity = "Hypertrophy Training (4 sets of 12)";
    } else {
      advice = "Excellent anabolic meal. Solid protein content.";
      activity = "Heavy Compound Lifts (Squat/Deadlift)";
    }
  } else {
    advice = "Balanced meal. Maintain hydration.";
    activity = "Yoga or Stretching.";
  }

  return {
    nutrition_summary: `Analyzed ${foodList.length} items. Total approx ${Math.round(totalMacros.calories)} kcal.`,
    macros: {
      calories: Math.round(totalMacros.calories),
      protein: Math.round(totalMacros.protein),
      carbs: Math.round(totalMacros.carbs),
      fats: Math.round(totalMacros.fats)
    },
    advice: advice,
    activity: activity,
    quote: "Consistency is the bridge between goals and accomplishment."
  };
}

module.exports = { analyzeFoodList };