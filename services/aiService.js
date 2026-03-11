const { processPlateIntent, loadIntentModel } = require('./intent');
const { generateExpertAdvice } = require('./response');

const analyzeFoodList = async (foodItems, userProfile, history = []) => {
    try {
        const { totalMacros, identifiedFoods } = await processPlateIntent(foodItems);
        const coaching = generateExpertAdvice(totalMacros, userProfile, history);

        return {
            macros: totalMacros,
            identifiedFoods: identifiedFoods,
            advice: coaching.advice,
            recommendedActivity: coaching.recommendedActivity,
            recommendedFoods: coaching.recommendedFoods,
            quote: coaching.quote
        };
    } catch (err) {
        console.error("AI Service Error:", err);
        throw err;
    }
};

const loadModel = async () => {
    try {
        await loadIntentModel();
    } catch (err) {
        console.error("❌ AI Service: Failed to load models:", err);
    }
};

module.exports = { loadModel, analyzeFoodList };