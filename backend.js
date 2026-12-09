const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const axios = require('axios');
const path = require('path');

const app = express();

// --- MIDDLEWARE ---
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// --- CONFIGURATION ---
const MONGO_U = 'mongodb://localhost:27017/allergy-app';
const JWT_SECRET = 'YOUR_SUPER_SECRET_KEY_CHANGE_ME';
const GEMINI_API_KEY = 'YOUR_GEMINI_API_KEY';
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/models/' + GEMINI_MODEL + ':generateContent?key=' + GEMINI_API_KEY;

// --- DATABASE CONNECTION ---
mongoose.connect(MONGO_U)
  .then(() => console.log('Connected to MongoDB'))
  .catch(err => console.error('MongoDB connection error:', err));

// --- SCHEMAS ---
const userSchema = new mongoose.Schema({
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true },
  password: { type: String, required: true },
  allergens: [{ type: String }]
});

const scanHistorySchema = new mongoose.Schema({
  userEmail: { type: String, required: true },
  productName: String,
  barcode: String,
  isSafe: Boolean,
  flaggedAllergens: [String],
  timestamp: { type: Date, default: Date.now }
});

const User = mongoose.model('User', userSchema);
const ScanHistory = mongoose.model('ScanHistory', scanHistorySchema);

// --- LAYER 1: ALLERGEN & DIET DICTIONARY (WITH COMMON TYPOS) ---
const ALLERGEN_FAMILIES = [
  {
    triggers: ['dairy', 'milk', 'milk product', 'milk products', 'lactose', 'casein', 'whey'],
    ingredients: [
      'milk', 'whey', 'casein', 'caseinate', 'lactose', 'butter', 'buttermilk',
      'cream', 'cheese', 'ghee', 'yogurt', 'yoghurt', 'yogourt', 'yougurt',
      'curd', 'custard', 'paneer', 'ricotta', 'mozzarella', 'parmesan', 'half-and-half'
    ]
  },
  {
    triggers: ['vegan', 'plant-based', 'plant based'],
    ingredients: [
      'milk', 'whey', 'casein', 'caseinate', 'lactose', 'butter', 'buttermilk',
      'cream', 'cheese', 'ghee', 'yogurt', 'yoghurt', 'yogourt', 'yougurt',
      'curd', 'custard', 'paneer', 'egg', 'eggs', 'albumin', 'mayonnaise', 'meringue',
      'honey', 'gelatin', 'meat', 'beef', 'pork', 'chicken', 'fish', 'tuna',
      'salmon', 'shrimp', 'crab', 'lobster', 'carmine', 'shellac'
    ]
  },
  {
    triggers: ['peanut', 'peanuts', 'groundnut'],
    ingredients: ['peanut', 'peanuts', 'arachis', 'groundnut', 'mandelonas', 'goober']
  },
  {
    triggers: ['tree nut', 'tree nuts', 'nuts'],
    ingredients: ['almond', 'cashew', 'pecan', 'pistachio', 'walnut', 'hazelnut', 'macadamia', 'filbert', 'brazil nut', 'pine nut', 'chestnut', 'praline', 'marzipan', 'nougat']
  },
  {
    triggers: ['gluten', 'wheat', 'celiac'],
    ingredients: ['wheat', 'gluten', 'barley', 'rye', 'spelt', 'farro', 'couscous', 'malt', 'seitan', 'durum', 'semolina', 'triticale', 'bulgur', 'kamut', 'graham']
  },
  {
    triggers: ['soy', 'soya', 'soybean'],
    ingredients: ['soy', 'soya', 'soybean', 'tofu', 'edamame', 'miso', 'tempeh', 'tamari', 'soy lecithin', 'textured vegetable protein']
  },
  {
    triggers: ['egg', 'eggs'],
    ingredients: ['egg', 'eggs', 'albumin', 'ovalbumin', 'globulin', 'lysozyme', 'mayonnaise', 'meringue', 'yolk']
  },
  {
    triggers: ['shellfish', 'crustacean'],
    ingredients: ['shrimp', 'crab', 'lobster', 'prawn', 'crawfish', 'crayfish', 'krill', 'clam', 'mussel', 'oyster', 'scallop', 'calamari', 'squid']
  },
  {
    triggers: ['fish', 'seafood'],
    ingredients: ['fish', 'tuna', 'salmon', 'cod', 'anchovy', 'sardine', 'mackerel', 'tilapia', 'trout', 'halibut', 'bass', 'pollock', 'worcestershire']
  }
];

function isCloseTypo(wordA, wordB) {
  if (!wordA || !wordB) return false;
  if (Math.abs(wordA.length - wordB.length) > 1) return false;
  if (wordA.length < 4 || wordB.length < 4) return false;

  let i = 0;
  let j = 0;
  let diffs = 0;

  while (i < wordA.length && j < wordB.length) {
    if (wordA[i] === wordB[j]) {
      i++;
      j++;
    } else {
      diffs++;
      if (diffs > 1) return false;
      if (wordA.length > wordB.length) i++;
      else if (wordB.length > wordA.length) j++;
      else {
        i++;
        j++;
      }
    }
  }

  if (i < wordA.length || j < wordB.length) diffs++;
  return diffs <= 1;
}

function matchesIngredientTerm(lowerText, words, term) {
  if (!term) return false;
  if (lowerText.includes(term)) return true;
  if (!term.includes(' ')) {
    return words.some(function(w) { return isCloseTypo(w, term); });
  }
  return false;
}

function sleep(ms) {
  return new Promise(function(resolve) { setTimeout(resolve, ms); });
}

// --- LAYER 2: GEMINI SEMANTIC CHECK WITH RETRY & FALLBACK ---
async function checkWithGeminiAI(userAllergens, ingredientsText) {
  if (!userAllergens || userAllergens.length === 0) return [];

  const prompt = 'You are a food allergy and dietary restriction analyzer. User allergies or dietary rules: ' + JSON.stringify(userAllergens) + '. Product ingredients: "' + ingredientsText + '". Flag ANY ingredient (even with minor spelling typos) that violates the user allergies OR dietary rules (for example: if Vegan, flag milk, yogurt/yougurt, dairy, eggs, honey, meat, gelatin; if allergic to Milk or Dairy, flag butter, ghee, whey, casein, yogurt/yougurt). Respond ONLY with valid JSON: {"matches": [{"userAllergen": "string", "foundIngredient": "string"}]}';

  const maxAttempts = 2;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await axios.post(GEMINI_URL, {
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0
        }
      }, { timeout: 12000 });

      const rawText = res.data.candidates[0].content.parts[0].text;
      const parsed = JSON.parse(rawText);
      if (Array.isArray(parsed.matches)) {
        return parsed.matches.map(function(m) {
          return m.userAllergen + ' (AI found: ' + m.foundIngredient + ')';
        });
      }
      return [];
    } catch (err) {
      const status = err.response ? err.response.status : null;
      const isRetryable = status === 503 || status === 429 || err.code === 'ECONNABORTED';
      console.warn('Gemini AI fallback unavailable (attempt ' + attempt + '):', err.response ? JSON.stringify(err.response.data) : err.message);
      if (isRetryable && attempt < maxAttempts) {
        await sleep(800 * attempt);
        continue;
      }
      return [];
    }
  }
}

// --- HYBRID SAFETY ENGINE ---
async function checkSafety(userAllergens, text) {
  const lowerText = String(text || '').toLowerCase();
  const words = lowerText.split(/[^a-z0-9-]+/).filter(Boolean);
  const flagged = [];

  userAllergens.forEach(function(userAllergen) {
    const cleanUserAllergen = userAllergen.toLowerCase().trim();

    if (matchesIngredientTerm(lowerText, words, cleanUserAllergen) && !flagged.includes(userAllergen)) {
      flagged.push(userAllergen);
    }

    ALLERGEN_FAMILIES.forEach(function(group) {
      const matchesTrigger = group.triggers.some(function(t) {
        return cleanUserAllergen.includes(t) || t.includes(cleanUserAllergen);
      });
      if (matchesTrigger) {
        const matchedItems = group.ingredients.filter(function(ing) {
          return matchesIngredientTerm(lowerText, words, ing);
        });
        if (matchedItems.length > 0) {
          const label = userAllergen + ' (found: ' + matchedItems.join(', ') + ')';
          if (!flagged.includes(label)) flagged.push(label);
        }
      }
    });
  });

  if (flagged.length === 0 && userAllergens.length > 0) {
    const aiMatches = await checkWithGeminiAI(userAllergens, text);
    aiMatches.forEach(function(item) {
      if (!flagged.includes(item)) flagged.push(item);
    });
  }

  return {
    isSafe: flagged.length === 0,
    flaggedAllergens: flagged,
    verdict: flagged.length > 0 ? 'UNSAFE' : 'SAFE'
  };
}

// --- AUTH MIDDLEWARE ---
const authenticate = function(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader) return res.status(401).json({ error: 'Authentication required' });

  const token = authHeader.split(' ')[1];
  jwt.verify(token, JWT_SECRET, function(err, decoded) {
    if (err) return res.status(401).json({ error: 'Invalid token' });
    req.user = decoded;
    next();
  });
};

// --- ROUTES ---
app.post('/api/auth/signup', async function(req, res) {
  try {
    const { name, email, password } = req.body;
    const hashedPassword = await bcrypt.hash(password, 10);
    const newUser = new User({ name: name, email: email, password: hashedPassword, allergens: [] });
    await newUser.save();
    res.status(201).json({ message: 'Account created successfully' });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/auth/login', async function(req, res) {
  try {
    const { email, password } = req.body;
    const user = await User.findOne({ email: email });
    if (!user) return res.status(404).json({ error: 'User not found' });

    const validPassword = await bcrypt.compare(password, user.password);
    if (!validPassword) return res.status(400).json({ error: 'Invalid credentials' });

    const token = jwt.sign({ userId: user._id, email: user.email }, JWT_SECRET, { expiresIn: '24h' });
    res.json({ token: token, user: { name: user.name, email: user.email, allergens: user.allergens } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/users/allergens', authenticate, async function(req, res) {
  try {
    const { allergen, action } = req.body;
    const user = await User.findById(req.user.userId);

    if (action === 'add' && !user.allergens.some(function(a) { return a.toLowerCase() === allergen.toLowerCase(); })) {
      user.allergens.push(allergen);
    } else if (action === 'remove') {
      user.allergens = user.allergens.filter(function(a) { return a.toLowerCase() !== allergen.toLowerCase(); });
    }

    await user.save();
    res.json({ allergens: user.allergens });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/scan', authenticate, async function(req, res) {
  try {
    const cleanCode = String(req.body.barcode || '').trim();
    if (!cleanCode) {
      return res.json({ verdict: 'UNKNOWN', message: 'No barcode provided.' });
    }

    const user = await User.findById(req.user.userId);

    const offUrl = 'https://world.openfoodfacts.org/api/v0/product/' + encodeUComponent(cleanCode) + '.json';
    const response = await axios.get(offUrl, {
      timeout: 10000,
      headers: { 'User-Agent': 'AllerMindScanner/1.0 (contact@AllerMind.local)' }
    });

    const product = response.data && response.data.status === 1 ? response.data.product : null;
    const ingredientsText = product && (product.ingredients_text || product.ingredients_text_en);

    if (!product || !ingredientsText) {
      return res.json({
        verdict: 'UNKNOWN',
        message: 'Product not found or missing ingredient list. Paste the ingredients into Ingredient Label Check below to verify.'
      });
    }

    const productName = product.product_name || product.product_name_en || 'Unknown Product';
    const analysis = await checkSafety(user.allergens, ingredientsText);

    const historyEntry = new ScanHistory({
      userEmail: user.email,
      productName: productName,
      barcode: cleanCode,
      isSafe: analysis.isSafe,
      flaggedAllergens: analysis.flaggedAllergens,
      timestamp: new Date()
    });
    await historyEntry.save();

    res.json({
      productName: productName,
      verdict: analysis.verdict,
      flaggedAllergens: analysis.flaggedAllergens,
      ingredients: ingredientsText
    });
  } catch (err) {
    console.warn('Barcode lookup error:', err.message);
    res.json({
      verdict: 'UNKNOWN',
      message: 'Could not retrieve product data right now. Paste the ingredient list into Ingredient Label Check below to verify.'
    });
  }
});

app.post('/api/check-text', authenticate, async function(req, res) {
  try {
    const { text } = req.body;
    const user = await User.findById(req.user.userId);
    const analysis = await checkSafety(user.allergens, text);
    res.json({
      verdict: analysis.verdict,
      flaggedAllergens: analysis.flaggedAllergens,
      message: analysis.verdict === 'UNSAFE' ? 'Warning: Found ' + analysis.flaggedAllergens.join(', ') : 'Product appears safe.'
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/history', authenticate, async function(req, res) {
  try {
    const history = await ScanHistory.find({ userEmail: req.user.email }).sort({ timestamp: -1 });
    res.json(history);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

const PORT = 3000;
app.listen(PORT, function() {
  console.log('Server running on http://localhost:' + PORT);
});
