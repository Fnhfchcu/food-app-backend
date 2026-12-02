const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const app = express();
const PORT = process.env.PORT || 5000;
const JWT_SECRET = "super_secret_food_delivery_app_2026";
const DB_FILE = path.join(__dirname, 'database.json');

// 1. فتح جدار الحماية (CORS) بالكامل لمتصفح Chrome وتطبيقات الهاتف
app.use(cors());
app.use((req, res, next) => {
    res.header("Access-Control-Allow-Origin", "*");
    res.header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
    res.header("Access-Control-Allow-Headers", "Origin, X-Requested-With, Content-Type, Accept, Authorization");
    if (req.method === 'OPTIONS') {
        return res.sendStatus(200);
    }
    next();
});

// إعدادات استقبال الصور والوثائق الكبيرة حتى 25 ميغابايت
app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ limit: '25mb', extended: true }));

// قراءة قاعدة البيانات المحلية
function readDB() {
    if (!fs.existsSync(DB_FILE)) {
        const initialData = { users: [], orders: [], meals: [], topups: [] };
        fs.writeFileSync(DB_FILE, JSON.stringify(initialData, null, 2));
        return initialData;
    }
    const data = fs.readFileSync(DB_FILE, 'utf-8');
    const parsed = JSON.parse(data);
    if (!parsed.topups) parsed.topups = [];
    if (!parsed.meals) parsed.meals = [];
    return parsed;
}

// حفظ البيانات
function writeDB(data) {
    fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2));
}

// فحص الشهر الأول المجاني للسائق (30 يوماً من تاريخ التسجيل)
function isDriverInFreeMonth(driverCreatedAt) {
    if (!driverCreatedAt) return true;
    const regDate = new Date(driverCreatedAt);
    const now = new Date();
    const diffDays = Math.ceil(Math.abs(now - regDate) / (1000 * 60 * 60 * 24));
    return diffDays <= 30;
}

const defaultMeals = [
    {
        "id": 1,
        "name": "برجر لحم كلاسيك فاخر",
        "category": "برجر",
        "price": 750,
        "rating": "4.9 ⭐",
        "time": "20-30 دقيقة ⏱️",
        "desc": "شريحة لحم بقري محلي مع جبنة شيدر ذائبة وصوص زادلي الخاص",
        "image": "https://images.unsplash.com/photo-1568901346375-23c9450c58cd?w=600",
        "restaurantName": "برجر كينغستار",
        "restaurantPhone": "0550112233"
    },
    {
        "id": 2,
        "name": "بيتزا روما الإيطالية",
        "category": "بيتزا",
        "price": 950,
        "rating": "4.9 ⭐",
        "time": "25-35 دقيقة ⏱️",
        "desc": "عجينة إيطالية هشة ومخمرة مع جبن الموزاريلا الفاخر والريحان",
        "image": "https://images.unsplash.com/photo-1513104890138-7c749659a591?w=600",
        "restaurantName": "بيتزا روما",
        "restaurantPhone": "0550445566"
    },
    {
        "id": 3,
        "name": "تاكوس فرنسي سوبريم",
        "category": "تاكوس",
        "price": 650,
        "rating": "4.8 ⭐",
        "time": "15-20 دقيقة ⏱️",
        "desc": "محشو بالدجاج المتبل والبطاطا المقلية مع صلصة الجبن الغنية",
        "image": "https://images.unsplash.com/photo-1565299585323-38d6b0865b47?w=600",
        "restaurantName": "تاكوس ديزاد",
        "restaurantPhone": "0550778899"
    }
];

// مسار لوحة الإدارة أونلاين
app.get('/admin', (req, res) => {
    const adminPath = path.join(__dirname, 'admin.html');
    if (fs.existsSync(adminPath)) res.sendFile(adminPath);
    else res.send("لوحة الإدارة: يرجى رفع ملف admin.html بجانب server.js");
});

// مخزن مؤقت لأكواد الـ SMS
let otpStore = {};

// ==========================================
// 1. مسارات فحص شبكات الجزائر وإرسال SMS OTP
// ==========================================

app.post('/api/auth/send-otp', (req, res) => {
    const { phone } = req.body;
    
    // فحص شبكات الجزائر: موبيليس 06، جيزي 07، أوريدو 05 (10 أرقام)
    const algeriaPhoneRegex = /^(05|06|07)[0-9]{8}$/;
    if (!phone || !algeriaPhoneRegex.test(phone.trim())) {
        return res.status(400).json({
            success: false,
            message: "❌ رقم غير صالح! يجب أن يبدأ بـ (05 أو 06 أو 07) ويتكون من 10 أرقام."
        });
    }

    // توليد كود سري من 4 أرقام
    const otpCode = Math.floor(1000 + Math.random() * 9000).toString();
    otpStore[phone.trim()] = {
        code: otpCode,
        expiresAt: Date.now() + 5 * 60 * 1000
    };

    console.log(`📲 [SMS OTP] تم إرسال رسالة إلى (${phone}): رمز تأكيد زادلي هو [${otpCode}]`);

    res.json({
        success: true,
        message: "تم إرسال رمز التحقق SMS بنجاح!",
        testOtp: otpCode
    });
});

app.post('/api/auth/verify-otp', (req, res) => {
    const { phone, otp } = req.body;
    const cleanPhone = phone ? phone.trim() : '';
    const record = otpStore[cleanPhone];

    if (!record) {
        return res.status(400).json({ success: false, message: "انتهت صلاحية الرمز، يرجى طلب رمز جديد!" });
    }

    if (record.code !== otp.trim()) {
        return res.status(400).json({ success: false, message: "❌ رمز الـ SMS غير صحيح! تأكد من الرمز." });
    }

    delete otpStore[cleanPhone];
    res.json({ success: true, message: "✅ تم تأكيد صحة رقم الهاتف بنجاح!" });
});

// ==========================================
// 2. مسارات الحسابات والأمان
// ==========================================

app.post('/api/auth/register', async (req, res) => {
    try {
        const { name, phone, password, role, extraInfo } = req.body;
        if (!name || !phone || !password) return res.status(400).json({ success: false, message: "بيانات ناقصة!" });

        const db = readDB();
        if (db.users.find(u => u.phone === phone)) return res.status(400).json({ success: false, message: "رقم الهاتف مسجل مسبقاً!" });

        const hashedPassword = await bcrypt.hash(password, 10);
        const assignedRole = role || 'customer';
        const isApproved = (assignedRole === 'customer');

        const newUser = {
            id: db.users.length + 1,
            name,
            phone,
            password: hashedPassword,
            role: assignedRole,
            isApproved: isApproved,
            wallet: { balance: 0, totalEarned: 0, totalOrders: 0 },
            extraInfo: extraInfo || {},
            createdAt: new Date().toISOString()
        };

        db.users.push(newUser);
        writeDB(db);

        res.status(201).json({
            success: true,
            isPending: !isApproved,
            message: isApproved ? "تم إنشاء الحساب بنجاح!" : "تم تسجيل طلبك وهو قيد مراجعة الإدارة!"
        });
    } catch (err) {
        res.status(500).json({ success: false, message: "خطأ: " + err.message });
    }
});

app.post('/api/auth/login', async (req, res) => {
    try {
        const { phone, password } = req.body;
        const db = readDB();

        const user = db.users.find(u => u.phone === phone);
        if (!user || !(await bcrypt.compare(password, user.password))) {
            return res.status(400).json({ success: false, message: "رقم الهاتف أو كلمة المرور غير صحيحة." });
        }

        if ((user.role === 'restaurant' || user.role === 'driver') && user.isApproved !== true) {
            return res.status(403).json({
                success: false,
                isPending: true,
                message: "عذراً! حسابك لا يزال قيد المراجعة والتحقق من طرف إدارة زادلي ⏳"
            });
        }

        const token = jwt.sign({ id: user.id, name: user.name, role: user.role }, JWT_SECRET, { expiresIn: '7d' });
        const isPromoActive = user.role === 'driver' ? isDriverInFreeMonth(user.createdAt) : false;

        res.json({
            success: true,
            token,
            user: { 
                id: user.id, 
                name: user.name, 
                phone: user.phone, 
                role: user.role,
                wallet: user.wallet || { balance: 0 },
                createdAt: user.createdAt,
                isPromoActive: isPromoActive 
            }
        });
    } catch (err) {
        res.status(500).json({ success: false, message: "خطأ: " + err.message });
    }
});

app.post('/api/auth/google-login', async (req, res) => {
    try {
        const { email, name, googleId } = req.body;
        const db = readDB();
        let user = db.users.find(u => u.email === email || (u.extraInfo && u.extraInfo.googleId === googleId));

        if (!user) {
            user = {
                id: db.users.length + 1,
                name: name || "مستخدم Google",
                phone: email,
                email: email,
                password: "google_secured_login",
                role: 'customer',
                isApproved: true,
                wallet: { balance: 0 },
                extraInfo: { googleId: googleId, authProvider: 'google' },
                createdAt: new Date().toISOString()
            };
            db.users.push(user);
            writeDB(db);
        }

        const token = jwt.sign({ id: user.id, name: user.name, role: user.role }, JWT_SECRET, { expiresIn: '7d' });
        res.json({ success: true, token, user: { id: user.id, name: user.name, phone: user.phone, role: user.role } });
    } catch (err) {
        res.status(500).json({ success: false, message: "فشل الدخول بـ Google: " + err.message });
    }
});

// ==========================================
// 3. المحفظة المالية وشحن BaridiMob
// ==========================================

app.post('/api/wallet/topup', (req, res) => {
    try {
        const { phone, amount, transactionId, receiptImage } = req.body;
        const db = readDB();
        const user = db.users.find(u => u.phone === phone);
        if (!user) return res.status(404).json({ success: false, message: "المستخدم غير موجود!" });

        const newTopup = {
            id: db.topups.length + 1,
            userId: user.id,
            userName: user.name,
            phone: user.phone,
            role: user.role,
            amount: parseInt(amount) || 1000,
            transactionId: transactionId || "غير محدد",
            receiptImage: receiptImage || null,
            status: "pending",
            createdAt: new Date().toISOString()
        };

        db.topups.unshift(newTopup);
        writeDB(db);
        res.status(201).json({ success: true, message: "تم إرسال وصل بريدي موب بنجاح!" });
    } catch (err) {
        res.status(500).json({ success: false, message: "فشل إرسال طلب الشحن" });
    }
});

app.get('/api/wallet/balance/:phone', (req, res) => {
    const db = readDB();
    const user = db.users.find(u => u.phone === req.params.phone);
    if (!user) return res.status(404).json({ success: false, message: "غير موجود" });
    res.json({
        balance: (user.wallet && user.wallet.balance) ? user.wallet.balance : 0,
        isPromoActive: user.role === 'driver' ? isDriverInFreeMonth(user.createdAt) : false
    });
});

// ==========================================
// 4. مسارات لوحة الإدارة (Admin)
// ==========================================

app.get('/api/admin/pending-users', (req, res) => {
    const db = readDB();
    res.json({ count: db.users.filter(u => u.isApproved === false).length, pendingUsers: db.users.filter(u => u.isApproved === false) });
});

app.put('/api/admin/approve-user/:id', (req, res) => {
    const userId = parseInt(req.params.id);
    const db = readDB();
    const user = db.users.find(u => u.id === userId);
    if (!user) return res.status(404).json({ success: false, message: "غير موجود" });
    user.isApproved = true;
    writeDB(db);
    res.json({ success: true, message: `تم تفعيل حساب ${user.name} بنجاح! ✅` });
});

app.get('/api/admin/pending-topups', (req, res) => {
    const db = readDB();
    res.json({ count: db.topups.filter(t => t.status === 'pending').length, topups: db.topups.filter(t => t.status === 'pending') });
});

app.put('/api/admin/approve-topup/:id', (req, res) => {
    const topupId = parseInt(req.params.id);
    const db = readDB();
    const topup = db.topups.find(t => t.id === topupId);
    if (!topup) return res.status(404).json({ success: false, message: "غير موجود" });

    const user = db.users.find(u => u.phone === topup.phone);
    if (user) {
        if (!user.wallet) user.wallet = { balance: 0 };
        user.wallet.balance = (user.wallet.balance || 0) + topup.amount;
    }
    topup.status = 'approved';
    writeDB(db);
    res.json({ success: true, message: `تم شحن الرصيد بنجاح! 💳✅` });
});

// ==========================================
// 5. المنيو والوجبات
// ==========================================

app.get('/api/meals', (req, res) => {
    const db = readDB();
    if (!db.meals || db.meals.length === 0) {
        db.meals = defaultMeals;
        writeDB(db);
    }
    res.json({ meals: db.meals });
});

app.post('/api/meals', (req, res) => {
    try {
        const { name, price, category, desc, image, restaurantName, restaurantPhone } = req.body;
        const db = readDB();
        if (!db.meals) db.meals = defaultMeals;

        const newMeal = {
            id: db.meals.length + 1,
            name,
            price: parseInt(price) || 500,
            category: category || "وجبات سريعة",
            desc: desc || "وجبة طازجة وشهية محضرة بعناية",
            image: image || "https://images.unsplash.com/photo-1568901346375-23c9450c58cd?w=600",
            rating: "جديد ⭐",
            time: "20-30 دقيقة ⏱️",
            restaurantName: restaurantName || "مطعم شريك",
            restaurantPhone: restaurantPhone || "0550000000"
        };

        db.meals.unshift(newMeal);
        writeDB(db);
        res.status(201).json({ success: true, message: "تمت إضافة الوجبة للمنيو!", meal: newMeal });
    } catch (err) {
        res.status(500).json({ success: false, message: "فشل إضافة الوجبة" });
    }
});

// ==========================================
// 6. الطلبات ومعادلة التسعير (300 د.ج / 600 د.ج وسقف 30 كم)
// ==========================================

app.post('/api/orders', (req, res) => {
    const { customerName, phone, mealName, address, totalPrice, restaurantPhone, deliveryType, distance } = req.body;
    const db = readDB();

    const rawMealPrice = parseInt(totalPrice) || 750;
    const dist = parseFloat(distance) || 3.0;

    // 🛑 فحص سقف المسافة الأقصى (30 كم)
    if (dist > 30) {
        return res.status(400).json({
            success: false,
            message: "❌ المسافة تتجاوز 30 كم! خارج نطاق التوصيل لضمان جودة وحرارة الأكل."
        });
    }

    // 🎯 تسعيرة التوصيل القطعية العادلة:
    // حتى 10 كم 👈 300 د.ج (30 ألف)
    // من 10 كم إلى 30 كم 👈 600 د.ج (60 ألف)
    const deliveryFee = (dist > 10) ? 600 : 300;
    const totalCashToCollect = rawMealPrice + deliveryFee;

    // 🎯 الحسبة المالية المزدوجة:
    // توصيل عمال المحل: 10% عمولة للمنصة، والمطعم يأخذ 90% + أجر التوصيل لعامله
    // توصيل كباتن زادلي: 15% عمولة للمنصة و 85% للمطعم
    const isSelfDelivery = (deliveryType === 'restaurant_fleet');
    const commissionRate = isSelfDelivery ? 0.10 : 0.15;
    const platformFromRestaurant = Math.round(rawMealPrice * commissionRate);
    const restaurantNet = isSelfDelivery 
        ? (rawMealPrice - platformFromRestaurant) + deliveryFee
        : (rawMealPrice - platformFromRestaurant);

    const pickupCode = Math.floor(1000 + Math.random() * 9000).toString();

    const newOrder = {
        orderId: db.orders.length + 1,
        deliveryType: deliveryType || 'zadly_fleet',
        pickupCode: pickupCode,
        customerName,
        phone,
        mealName,
        address,
        distance: dist,
        totalPrice: `${totalCashToCollect} د.ج`,
        financials: {
            rawMealPrice: `${rawMealPrice} د.ج`,
            restaurantNet: `${restaurantNet} د.ج`,
            restaurantCommission: `${platformFromRestaurant} د.ج (نسبة ${(commissionRate * 100).toFixed(0)}%)`,
            deliveryFee: `${deliveryFee} د.ج`,
            totalCash: `${totalCashToCollect} د.ج`,
            isSelfDelivery: isSelfDelivery
        },
        restaurantPhone: restaurantPhone || "0550112233",
        assignedDriver: isSelfDelivery ? { name: "عامل توصيل المطعم", phone: restaurantPhone || "0550112233" } : null,
        driverFinancials: null,
        status: "قيد التحضير في المطبخ 👨‍🍳",
        time: new Date().toLocaleTimeString('ar-DZ')
    };

    db.orders.push(newOrder);
    writeDB(db);

    res.status(201).json({ success: true, message: "تم تسجيل الطلب وحساب التسعيرة والمسافة بدقة!", order: newOrder });
});

app.get('/api/orders', (req, res) => {
    const db = readDB();
    res.json({ orders: db.orders });
});

// التحقق من كود الاستلام وحساب أجر ومستحقات السائق بدقة
app.put('/api/orders/:id/pickup-verify', (req, res) => {
    const orderId = parseInt(req.params.id);
    const { enteredCode, driverName, driverPhone } = req.body;
    const db = readDB();

    const order = db.orders.find(o => o.orderId === orderId);
    if (!order) return res.status(404).json({ success: false, message: "الطلب غير موجود!" });

    if (order.pickupCode !== enteredCode.toString().trim()) {
        return res.status(400).json({ success: false, message: "❌ كود الاستلام غير صحيح! تأكد من المطعم." });
    }

    const driver = db.users.find(u => u.phone === driverPhone);
    const isFreeMonth = isDriverInFreeMonth(driver ? driver.createdAt : null);

    // استخراج أجر التوصيل المسجل في الطلب (300 أو 600 د.ج)
    const deliveryFee = parseInt(order.financials.deliveryFee) || 300;
    
    // عمولة المنصة: 0% في الشهر الأول، و 10% بعد انقضاء الشهر الأول
    const driverCommission = isFreeMonth ? 0 : Math.round(deliveryFee * 0.10);
    const driverNet = deliveryFee - driverCommission;

    order.status = "المندوب استلم الوجبة وهو في الطريق إليك 🚴‍♂️";
    order.assignedDriver = { name: driverName, phone: driverPhone };
    order.driverFinancials = {
        deliveryFee: `${deliveryFee} د.ج`,
        driverNet: `${driverNet} د.ج`,
        driverCommission: `${driverCommission} د.ج`,
        isFreePromo: isFreeMonth
    };

    writeDB(db);

    res.json({
        success: true,
        message: isFreeMonth 
            ? `✅ تم تأكيد الكود! (عرض الشهر الأول: أرباحك ${deliveryFee} د.ج كاملة بدون عمولة للمنصة 🎉)` 
            : `✅ تم تأكيد الكود! (أجرتك الصافية ${driverNet} د.ج بعد خصم 10% للمنصة)`,
        order
    });
});

app.put('/api/orders/:id/status', (req, res) => {
    const orderId = parseInt(req.params.id);
    const { newStatus } = req.body;
    const db = readDB();

    const order = db.orders.find(o => o.orderId === orderId);
    if (!order) return res.status(404).json({ success: false, message: "الطلب غير موجود!" });

    order.status = newStatus;

    // عند اكتمال تسليم الوجبة بنجاح: خصم عمولة السائق من رصيد محفظته المشحونة مسبقاً
    if (newStatus.includes("تسليم") && order.driverFinancials) {
        const comm = parseInt(order.driverFinancials.driverCommission) || 0;
        if (comm > 0 && order.assignedDriver) {
            const driver = db.users.find(u => u.phone === order.assignedDriver.phone);
            if (driver && driver.wallet) {
                driver.wallet.balance = Math.max(0, (driver.wallet.balance || 0) - comm);
            }
        }
    }

    writeDB(db);
    res.json({ success: true, order });
});

// فحص جاهزية السيرفر
app.get('/', (req, res) => {
    res.json({ message: "سيرفر زادلي شغال بنظام التسعير القطعي (300/600 د.ج) ونظام SMS OTP والمحفظة الرقمية 🚀💰" });
});

app.listen(PORT, () => {
    console.log(`🚀 السيرفر شغال بنجاح على المنفذ: ${PORT}`);
});
