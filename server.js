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

app.use(cors());
app.use(express.json());

// --- DATABASE & AI SETUP ---
mongoose.connect(process.env.MONGO_URI)
  .then(async () => {
    console.log("✅ MongoDB Connected Successfully");
    await loadModel(); 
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

    // Check if user already exists
    let user = await User.findOne({ email });
    if (user) {
      return res.status(400).json({ message: "User already exists with this email" });
    }

    // Hash the password for security
    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);

    // Create and save the new user
    user = new User({
      name,
      email,
      password: hashedPassword
    });

    await user.save();

    res.status(201).json({ message: "User created successfully!" });
  } catch (err) {
    console.error("Signup Error:", err.message);
    res.status(500).json({ message: "Server Error during signup" });
  }
});

// 2. LOGIN ROUTE
app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;

    // Find the user by email
    const user = await User.findOne({ email });
    if (!user) {
      return res.status(400).json({ message: "Invalid email or password" });
    }

    // Compare passwords
    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return res.status(400).json({ message: "Invalid email or password" });
    }

    // Generate a JWT Token
    const payload = { id: user._id };
    const token = jwt.sign(payload, process.env.JWT_SECRET, { expiresIn: '7d' });

    // Send token and user info back to frontend
    res.json({ 
      token, 
      user: { 
        id: user._id, 
        name: user.name, 
        email: user.email, 
        profile: user.profile 
      } 
    });
  } catch (err) {
    console.error("Login Error:", err.message);
    res.status(500).json({ message: "Server Error during login" });
  }
});

// 3. UPDATE PROFILE
app.put('/api/user/profile', authenticate, async (req, res) => {
  try {
    const { age, gender, height, weight, goal, activityLevel } = req.body;
    
    const updateFields = { "profile.isProfileComplete": true };
    if (age) updateFields["profile.age"] = age;
    if (gender) updateFields["profile.gender"] = gender;
    if (height) updateFields["profile.height"] = height;
    if (weight) updateFields["profile.weight"] = weight;
    if (goal) updateFields["profile.goal"] = goal;
    if (activityLevel) updateFields["profile.activityLevel"] = activityLevel;

    const updatedUser = await User.findByIdAndUpdate(
      req.user.id, 
      { $set: updateFields },
      { new: true }
    );
    res.json({ success: true, user: updatedUser });
  } catch (err) {
    console.error("Profile Update Error:", err.message);
    res.status(500).json({ message: "Error updating profile" });
  }
});

// 4. GET HISTORY
app.get('/api/user/history', authenticate, async (req, res) => {
  try {
    const limit = parseInt(req.query.limit) || 10;
    const history = await DietarySession.find({ userId: req.user.id })
      .sort({ createdAt: -1 }).limit(limit).lean();
    res.json(history);
  } catch (err) {
    console.error("History Fetch Error:", err.message);
    res.status(500).json({ message: "Error fetching history" });
  }
});

// 5. PROCESS & SAVE SESSION
app.post('/api/user/session', authenticate, async (req, res) => {
  try {
    const { foods, goal } = req.body; 
    const userId = req.user.id;

    const user = await User.findById(userId).lean();
    if (!user) return res.status(404).json({ message: "User not found" });

    const sessionHistory = await DietarySession.find({ userId }).sort({ createdAt: -1 }).limit(3).lean();
    
    // Call your AI service
    const analysisResult = await analyzeFoodList(foods, user.profile || {}, sessionHistory);

    // Map names properly for the schema
    const formattedFoods = analysisResult.identifiedFoods.map(food => ({
        ...food,
        name: food.match || food.input 
    }));

    const newSession = await DietarySession.create({
      userId,
      goal: goal || user.profile?.goal,
      foods: formattedFoods,
      macros: analysisResult.macros,
      advice: analysisResult.advice,
      recommendedActivity: analysisResult.recommendedActivity,
      recommendedFoods: analysisResult.recommendedFoods,
      quote: analysisResult.quote
    });

    res.json(newSession);
  } catch (error) {
    console.error("Session Processing Error:", error.message);
    res.status(500).json({ message: "AI Analysis failed" });
  }
});

// --- START SERVER ---
app.listen(PORT, () => console.log(`⚡ SmartNutri AI Server running on port ${PORT}`));