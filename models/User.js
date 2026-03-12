const mongoose = require('mongoose');

const UserSchema = new mongoose.Schema({
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true },
  password: { type: String, required: true },
  profile: {
    age: String,
    gender: String,
    height: String,
    weight: String,
    activityLevel: { type: String, default: 'Sedentary (office job)' },
    goal: { type: String, default: 'Maintenance' }, // Default fixed to match frontend
    isProfileComplete: { type: Boolean, default: false }
  }
});

// Fixed for Next.js to prevent hot-reload crashes
module.exports = mongoose.models.User || mongoose.model('User', UserSchema);