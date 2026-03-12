require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

// Import Models and Services
const User = require('./models/User');
const DietarySession = require('./models/DietarySession');
const { loadModel, analyzeFoodList } = require('./services/aiService'); 

const app = express();
const PORT = process.env.PORT || 5000;

// Middleware
app.use(cors());
app.use(express.json());

// --- DATABASE & AI SETUP ---
mongoose.connect(process.env.MONGO_URI, {
    useNewUrlParser: true,
    useUnifiedTopology: true,
    authMechanism: 'DEFAULT' 
})
.then(async () => {
  console.log("✅ MongoDB Connected Successfully");
  try {
      if (typeof loadModel === 'function') {
          await loadModel(); 
          console.log("✅ AI Model Loaded Successfully");
      }
  } catch (err) {
      console.log("⚠️ Note: AI Model not loaded (optional based on your aiService setup)");
  }
})
.catch(err => console.error("❌ DB Connection Error:", err.message));

// --- AUTH MIDDLEWARE ---
const authenticate = (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (!authHeader) return res.status(401).json({ message: "No token, authorization denied" });

  const token = authHeader.split(" ")[1];
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    req.user = decoded; 
    next();
  } catch (e) {
    res.status(401).json({ message: "Token is not valid" });
  }
};

// --- ROUTES ---

// 1. SIGNUP ROUTE
app.post('/api/auth/signup', async (req, res) => {
  try {
    const { name, email, password } = req.body;
    let user = await User.findOne({ email });
    if (user) return res.status(400).json({ message: "User already exists with this email" });

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);

    user = new User({ name, email, password: hashedPassword });
    await user.save();
    res.status(201).json({ message: "User created successfully!" });
  } catch (err) {
    res.status(500).json({ message: "Server Error during signup" });
  }
});

// 2. LOGIN ROUTE
app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    const user = await User.findOne({ email });
    if (!user) return res.status(400).json({ message: "Invalid email or password" });

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) return res.status(400).json({ message: "Invalid email or password" });

    const payload = { id: user._id };
    const token = jwt.sign(payload, process.env.JWT_SECRET, { expiresIn: '7d' });

    res.json({ token, user: { id: user._id, name: user.name, email: user.email, profile: user.profile } });
  } catch (err) {
    res.status(500).json({ message: "Server Error during login" });
  }
});

// 3. UPDATE PROFILE
app.put('/api/user/profile', authenticate, async (req, res) => {
  try {
    const { age, gender, height, weight, goal, activityLevel, voiceGender } = req.body;
    const updateFields = { "profile.isProfileComplete": true };
    if (age) updateFields["profile.age"] = age;
    if (gender) updateFields["profile.gender"] = gender;
    if (height) updateFields["profile.height"] = height;
    if (weight) updateFields["profile.weight"] = weight;
    if (goal) updateFields["profile.goal"] = goal;
    if (activityLevel) updateFields["profile.activityLevel"] = activityLevel;
    if (voiceGender) updateFields["profile.voiceGender"] = voiceGender;

    const updatedUser = await User.findByIdAndUpdate(req.user.id, { $set: updateFields }, { new: true });
    res.json({ success: true, user: updatedUser });
  } catch (err) {
    res.status(500).json({ message: "Error updating profile" });
  }
});

// 4. GET HISTORY
app.get('/api/user/history', authenticate, async (req, res) => {
  try {
    const limit = parseInt(req.query.limit) || 10;
    const history = await DietarySession.find({ userId: req.user.id }).sort({ createdAt: -1 }).limit(limit).lean();
    res.json(history);
  } catch (err) {
    res.status(500).json({ message: "Error fetching history" });
  }
});

// 5. PROCESS & SAVE SESSION (Online Mode)
app.post('/api/user/session', authenticate, async (req, res) => {
  try {
    const { foods, goal, totalMacros, date } = req.body; 
    const userId = req.user.id;
    const user = await User.findById(userId).lean();
    if (!user) return res.status(404).json({ message: "User not found" });

    const sessionHistory = await DietarySession.find({ userId }).sort({ createdAt: -1 }).limit(3).lean();
    
    let analysisResult = {};
    if (typeof analyzeFoodList === 'function') {
        analysisResult = await analyzeFoodList(foods, user.profile || {}, sessionHistory);
    } else {
        analysisResult = { advice: "Great job tracking.", recommendedActivity: null, recommendedFoods: [], quote: "Consistency is key." };
    }

    const newSession = await DietarySession.create({
      userId, goal: goal || user.profile?.goal, foods, macros: totalMacros, date: date || new Date().toISOString(),
      advice: analysisResult.advice, recommendedActivity: analysisResult.recommendedActivity,
      recommendedFoods: analysisResult.recommendedFoods, quote: analysisResult.quote
    });
    res.json(newSession);
  } catch (error) {
    res.status(500).json({ message: "AI Analysis failed" });
  }
});

// 6. SYNC OFFLINE DATA
app.post('/api/user/sync', authenticate, async (req, res) => {
    try {
        const { sessions } = req.body;
        const userId = req.user.id;
        if (!sessions || !Array.isArray(sessions)) return res.status(400).json({ message: "Invalid session array." });

        const syncPromises = sessions.map(async (offlineSession) => {
            return DietarySession.create({
                userId, goal: "Synced Offline Session", date: offlineSession.timestamp, foods: offlineSession.meal_items,
                macros: { calories: offlineSession.total_calories, protein: offlineSession.total_protein, carbs: offlineSession.total_carbs, fats: offlineSession.total_fat },
                advice: "This meal was logged offline and synced automatically.", quote: "Data successfully restored!"
            });
        });
        await Promise.all(syncPromises);
        res.status(200).json({ message: `Successfully synced ${sessions.length} offline sessions.` });
    } catch (error) {
        res.status(500).json({ message: "Failed to sync offline data." });
    }
});

// 7. DELETE SESSION 
app.delete('/api/user/session/:id', authenticate, async (req, res) => {
    try {
        const sessionId = req.params.id;
        const session = await DietarySession.findOne({ _id: sessionId, userId: req.user.id });
        if (!session) return res.status(404).json({ message: "Session not found or unauthorized" });

        await DietarySession.deleteOne({ _id: sessionId });
        res.status(200).json({ message: "Session deleted successfully" });
    } catch (error) {
        res.status(500).json({ message: "Server Error during deletion" });
    }
});

// 8. UPDATE / EDIT SESSION 
app.put('/api/user/session/:id', authenticate, async (req, res) => {
    try {
        const sessionId = req.params.id;
        const { foods, goal, totalMacros, date } = req.body;
        const userId = req.user.id;

        const session = await DietarySession.findOne({ _id: sessionId, userId });
        if (!session) return res.status(404).json({ message: "Session not found" });

        const user = await User.findById(userId).lean();
        const sessionHistory = await DietarySession.find({ userId }).sort({ createdAt: -1 }).limit(3).lean();
        
        // Re-analyze the updated meal
        let analysisResult = {};
        if (typeof analyzeFoodList === 'function') {
            analysisResult = await analyzeFoodList(foods, user.profile || {}, sessionHistory);
        } else {
            analysisResult = { advice: "Meal updated successfully.", recommendedActivity: null, recommendedFoods: [], quote: "Adjustments lead to progress." };
        }

        const updatedSession = await DietarySession.findByIdAndUpdate(
            sessionId,
            { foods, macros: totalMacros, date: date || session.date, advice: analysisResult.advice, recommendedActivity: analysisResult.recommendedActivity, recommendedFoods: analysisResult.recommendedFoods, quote: analysisResult.quote },
            { new: true }
        );

        res.status(200).json(updatedSession);
    } catch (error) {
        console.error("Update Error:", error.message);
        res.status(500).json({ message: "Server Error during update" });
    }
});

// --- START SERVER ---
app.listen(PORT, () => console.log(`⚡ SmartNutri AI Server running on port ${PORT}`));