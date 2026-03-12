require('dotenv').config();

const express = require('express');
const router = express();
const ejs = require('ejs')
const mysql = require('mysql2/promise'); 
const jwt = require('jsonwebtoken');
const multer = require('multer');
const B2 = require('backblaze-b2');
const nodemailer = require('nodemailer');
const { v4: uuidv4 } = require('uuid');
const { gatekeeper } = require('../middleware/auth');



// Create a MySQL connection pool
const pool = mysql.createPool({
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASS,
  database: process.env.DB_NAME,
});


const upload = multer({ storage: multer.memoryStorage() });
const b2 = new B2({
    applicationKeyId: process.env.B2_ACCOUNT_ID,
    applicationKey: process.env.B2_APPLICATION_KEY
});


//MALER ROUTE
const transporter = nodemailer.createTransport({
  service: 'Gmail',
  auth: {
    user: 'asks@gmail.com',
    pass: 'znad cppk dqjp bqno'
  }
});




router.get('/', gatekeeper(false), async (req, res) => {
    try {
        const gender = req.query.gender || 'Female';

        const [typesData] = await pool.query(
            'SELECT DISTINCT type FROM products WHERE gender = ? OR gender = "Unisex"', 
            [gender]
        );
        
        const types = typesData.map(t => t.type).sort();
        const previews = {};

        for (const type of types) {
            const [products] = await pool.query(
                'SELECT * FROM products WHERE type = ? AND (gender = ? OR gender = "Unisex") ORDER BY created_at DESC LIMIT 8',
                [type, gender]
            );
            previews[type] = products;
        }

        res.render('shop_main', { 
            types, 
            previews, 
            currentGender: gender,
            user: req.user 
        });
    } catch (err) {
        
        res.status(500).send('Internal server error');
    }
});

 
router.get('/shop', gatekeeper(false), async (req, res) => {
    try {
        const gender = req.query.gender || 'Female';

        const [typesData] = await pool.query(
            'SELECT DISTINCT type FROM products WHERE gender = ? OR gender = "Unisex"', 
            [gender]
        );
        
        const types = typesData.map(t => t.type).sort();
        const previews = {};

        for (const type of types) {
            const [products] = await pool.query(
                'SELECT * FROM products WHERE type = ? AND (gender = ? OR gender = "Unisex") ORDER BY created_at DESC LIMIT 8',
                [type, gender]
            );
            previews[type] = products;
        }

        res.render('shop_main', { 
            types, 
            previews, 
            currentGender: gender,
            user: req.user 
        });
    } catch (err) {
        
        res.status(500).send('Internal server error');
    }
});


router.get('/shop/:type', gatekeeper(false), async (req, res) => {
  try {
    const type = req.params.type;
    const gender = req.query.gender || 'Female';
    const page = req.query.page ? parseInt(req.query.page) : 1;
    const limit = 12;
    const offset = (page - 1) * limit;

    const [products] = await pool.query(
      'SELECT * FROM products WHERE type = ? AND (gender = ? OR gender = "Unisex") ORDER BY created_at DESC LIMIT ? OFFSET ?',
      [type, gender, limit, offset]
    );

    const [countResult] = await pool.query(
      'SELECT COUNT(*) as total FROM products WHERE type = ? AND (gender = ? OR gender = "Unisex")',
      [type, gender]
    );
    
    const totalPages = Math.ceil(countResult[0].total / limit);

    res.render('shop', { 
      products, 
      type, 
      currentGender: gender, 
      currentPage: page, 
      totalPages, 
      user: req.user 
    });
  } catch (err) {
    
    res.status(500).send('Internal server error');
  }
});


router.get('/product/:id', gatekeeper(false), async (req, res) => {
    try {
        const productId = req.params.id;

        const [productRows] = await pool.query('SELECT * FROM products WHERE id = ?', [productId]);
        if (productRows.length === 0) return res.status(404).send('Jewelry not found');
        const product = productRows[0];

        const [statsRows] = await pool.query(`
            SELECT 
                COUNT(comment) as totalReviews, 
                COUNT(rating) as totalRatings, 
                AVG(rating) as avgRating 
            FROM reviews 
            WHERE product_id = ?`, [productId]);

        const [allReviews] = await pool.query(
            'SELECT * FROM reviews WHERE product_id = ? AND comment IS NOT NULL ORDER BY created_at DESC', 
            [productId]
        );

        let hasRated = false;
        if (req.user) {
            const [check] = await pool.query(
                'SELECT id FROM reviews WHERE product_id = ? AND user_id = ? AND rating IS NOT NULL', 
                [productId, req.user.id]
            );
            hasRated = check.length > 0;
        }

        const [similar] = await pool.query(`
            SELECT * FROM products 
            WHERE id != ? 
            AND (type = ? OR (color = ? AND gender = ?))
            ORDER BY (type = ?) DESC, RAND() 
            LIMIT 6`, 
            [productId, product.type, product.color, product.gender, product.type]
        );


        let inWishlist = false;
        if (req.user) {
            const [wishCheck] = await pool.query(
                'SELECT id FROM wishlist WHERE user_id = ? AND product_id = ?',
                [req.user.id, productId]
            );
            inWishlist = wishCheck.length > 0;
        }
        


        res.render('product_detail', { 
            product, 
            stats: statsRows[0] || { totalReviews: 0, totalRatings: 0, avgRating: 0 }, 
            allReviews, 
            hasRated,
            similar,
            user: req.user,
            inWishlist
        });
    } catch (err) {
        
        res.status(500).send('Error loading product');
    }
});


router.post('/api/rate', gatekeeper(false), async (req, res) => {
    try {
        const { productId, rating } = req.body;
        const userId = req.user.id;

        const [existing] = await pool.query(
            'SELECT id FROM reviews WHERE product_id = ? AND user_id = ? AND rating IS NOT NULL', 
            [productId, userId]
        );
        if (existing.length > 0) return res.json({ success: false, message: "Already rated." });

        const [userRows] = await pool.query('SELECT firstname FROM users WHERE id = ?', [userId]);
        const actualName = userRows.length > 0 ? userRows[0].firstname : 'Valued Customer';

        await pool.query(
            'INSERT INTO reviews (product_id, user_id, firstname, rating) VALUES (?, ?, ?, ?)',
            [productId, userId, actualName, rating]
        );

        res.json({ success: true });
    } catch (err) { 
        
        res.status(500).json({ success: false }); 
    }
});


router.post('/api/review', gatekeeper(false), async (req, res) => {
    try {
        const { productId, comment } = req.body;
        const userId = req.user.id;

        if (comment.length > 250) {
            return res.status(400).json({ success: false, message: "Review too long." });
        }

        const [userRows] = await pool.query('SELECT firstname FROM users WHERE id = ?', [userId]);
        
        if (userRows.length === 0) {
            return res.status(404).json({ success: false, message: "User not found." });
        }

        const actualFirstName = userRows[0].firstname;

        await pool.query(
            'INSERT INTO reviews (product_id, user_id, firstname, comment) VALUES (?, ?, ?, ?)',
            [productId, userId, actualFirstName, comment]
        );

        res.json({ success: true });
    } catch (err) { 
        
        res.status(500).json({ success: false }); 
    }
});


router.delete('/api/review/:id', gatekeeper(false), async (req, res) => {
    try {
        const [result] = await pool.query(
            'DELETE FROM reviews WHERE id = ? AND user_id = ?',
            [req.params.id, req.user.id]
        );
        
        if (result.affectedRows > 0) {
            res.json({ success: true });
        } else {
            res.status(403).json({ success: false, message: "Unauthorized" });
        }
    } catch (err) {
        
        res.status(500).json({ success: false });
    }
});


router.get('/cart', gatekeeper(true), async (req, res) => {
    try {
        const [items] = await pool.query(`
            SELECT cart.id, cart.quantity, products.name, products.price, products.image_url, products.stock_quantity, products.id as product_id
            FROM cart 
            JOIN products ON cart.product_id = products.id 
            WHERE cart.user_id = ?`, [req.user.id]);
        const grandTotal = items.reduce((acc, item) => acc + (item.price * item.quantity), 0);
        res.render('cart', { items, grandTotal, user: req.user });
    } catch (err) { 
        
        res.status(500).send("Error"); 
    }
});


router.post('/cart/add', gatekeeper(true), async (req, res) => {
    if (!req.user) return res.json({ success: false, message: "Please login first!" });
    const { productId, quantity } = req.body;
    const qtyToAdd = parseInt(quantity);

    try {
        const [product] = await pool.query('SELECT stock_quantity FROM products WHERE id = ?', [productId]);
        if (product.length === 0) return res.json({ success: false, message: "Not found." });
        if (product[0].stock_quantity < qtyToAdd) return res.json({ success: false, message: "Not enough stock." });

        await pool.query('UPDATE products SET stock_quantity = stock_quantity - ? WHERE id = ?', [qtyToAdd, productId]);

        const [existing] = await pool.query('SELECT id FROM cart WHERE user_id = ? AND product_id = ?', [req.user.id, productId]);
        if (existing.length > 0) {
            await pool.query('UPDATE cart SET quantity = quantity + ? WHERE id = ?', [qtyToAdd, existing[0].id]);
        } else {
            await pool.query('INSERT INTO cart (user_id, product_id, quantity) VALUES (?, ?, ?)', [req.user.id, productId, qtyToAdd]);
        }
        res.json({ success: true });
    } catch (err) { 
        
        res.status(500).json({ success: false }); 
    }
});


router.post('/cart/update', gatekeeper(true), async (req, res) => {
    const { cartId, newQty } = req.body;
    const nQty = parseInt(newQty);
    try {
        const [cartItem] = await pool.query('SELECT product_id, quantity FROM cart WHERE id = ?', [cartId]);
        const [product] = await pool.query('SELECT stock_quantity FROM products WHERE id = ?', [cartItem[0].product_id]);
        
        const diff = nQty - cartItem[0].quantity;

        if (diff > product[0].stock_quantity) return res.json({ success: false, message: "Not enough stock" });

        await pool.query('UPDATE products SET stock_quantity = stock_quantity - ? WHERE id = ?', [diff, cartItem[0].product_id]);

        await pool.query('UPDATE cart SET quantity = ? WHERE id = ?', [nQty, cartId]);
        
        res.json({ success: true });
    } catch (err) { 
        
        res.json({ success: false }); 
    }
});


router.post('/cart/delete', gatekeeper(true), async (req, res) => {
    try {
        const [cartItem] = await pool.query('SELECT product_id, quantity FROM cart WHERE id = ? AND user_id = ?', [req.body.cartId, req.user.id]);
        if (cartItem.length > 0) {
            await pool.query('UPDATE products SET stock_quantity = stock_quantity + ? WHERE id = ?', [cartItem[0].quantity, cartItem[0].product_id]);
 
            await pool.query('DELETE FROM cart WHERE id = ?', [req.body.cartId]);
            res.json({ success: true });
        } else {
            res.json({ success: false });
        }
    } catch (err) { 
        res.json({ success: false }); 
    }
});


router.post('/api/wishlist/toggle', gatekeeper(true), async (req, res) => {
    if (!req.user) return res.json({ success: false, message: "Please login first!" });
    const { productId } = req.body;
    try {
        const [existing] = await pool.query('SELECT id FROM wishlist WHERE user_id = ? AND product_id = ?', [req.user.id, productId]);
        
        if (existing.length > 0) {
            await pool.query('DELETE FROM wishlist WHERE id = ?', [existing[0].id]);
            return res.json({ success: true, added: false });
        } else {
            await pool.query('INSERT INTO wishlist (user_id, product_id) VALUES (?, ?)', [req.user.id, productId]);
            return res.json({ success: true, added: true });
        }
    } catch (err) { 
        
        res.status(500).json({ success: false }); 
    }
});



router.post('/checkout/confirm', gatekeeper(true), upload.single('paymentScreenshot'), async (req, res) => {
    const { transaction_id } = req.body;

    if (!req.user) return res.status(401).send("Login required!");
    
    if (!req.file) {
        return res.status(400).send("A payment screenshot is required to confirm your order.");
    }

    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();

        // 1. Upload to Backblaze
        await b2.authorize();
        const uploadUrl = await b2.getUploadUrl({ bucketId: process.env.B2_BUCKET_ID });
        const fileName = `receipts/${Date.now()}-${req.user.id}-payment.jpg`;
        
        await b2.uploadFile({
            uploadUrl: uploadUrl.data.uploadUrl,
            uploadAuthToken: uploadUrl.data.authorizationToken,
            fileName: fileName,
            data: req.file.buffer,
        });

        const screenshotUrl = `https://f005.backblazeb2.com/file/${process.env.B2_BUCKET_NAME}/${fileName}`;


        // 2. Get current cart items
        const [cartItems] = await connection.query(`
            SELECT products.name, products.price, cart.quantity 
            FROM cart 
            JOIN products ON cart.product_id = products.id 
            WHERE cart.user_id = ?`, [req.user.id]);

        if (cartItems.length === 0) throw new Error("Cart is empty");

        const batchUuid = uuidv4();
        const currentTime = new Date();

        // 3. Move items to orders table with the shared UUID and Timestamp
        for (let item of cartItems) {
            await connection.query(
                `INSERT INTO orders (user_id, transaction_id, momo_id, product_name, price, quantity, status, created_at) 
         VALUES (?, ?, ?, ?, ?, ?, 'PENDING', ?)`,
        [
            req.user.id, 
            batchUuid,
            screenshotUrl,
            item.name, 
            item.price, 
            item.quantity, 
            currentTime
        ]
    );
}

        // 4. Clear cart
        await connection.query('DELETE FROM cart WHERE user_id = ?', [req.user.id]);
 
        // 5. Fetch for Email
        const [thisTransaction] = await connection.query(
            `SELECT product_name, price, quantity, created_at FROM orders WHERE user_id = ? AND transaction_id = ?`, 
            [req.user.id, batchUuid]
        );


// 6. Build Email Content
let itemRows = '';
let total = 0;

thisTransaction.forEach(item => {
    const subtotal = item.price * item.quantity;
    total += subtotal;
    
    // Formatting the time for the "Time" column
    const exactTime = new Date(item.created_at).toLocaleString('en-US', {
        hour: '2-digit', 
        minute: '2-digit', 
        second: '2-digit', 
        hour12: true 
    });

    itemRows += `
        <tr style="border-bottom: 1px solid #ffeed7">
            <td style="padding: 12px; text-align: left; font-size: 14px; color: #333;">${item.product_name}</td>
            <td style="padding: 12px; text-align: center; font-size: 12px; color: #666;">${exactTime}</td>
            <td style="padding: 12px; text-align: center; font-size: 14px; color: #333;">${item.quantity}</td>
            <td style="padding: 12px; text-align: right; font-size: 14px; font-weight: bold; color: #1a1a1a;">$${subtotal.toFixed(2)}</td>
        </tr>`;
});

const [userData] = await pool.query('SELECT email FROM users WHERE id = ?', [req.user.id]);
const recipientEmail = userData[0].email;
// 6. Set up the Email with the 4-Column Header
const mailOptions = {
    from: 'asks@gmail.com',
    to: recipientEmail,
    subject: `Order Statement: Ref ${batchUuid.slice(0, 8)}`,
    html: `
        <div style="font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; background-color: #F1E9DE; padding: 40px 20px;">
            <div style="background: white; padding: 30px; border-radius: 12px; max-width: 700px; margin: auto; box-shadow: 0 10px 30px rgba(0,0,0,0.05);">
                
                <h2 style="color: #1a1a1a; text-align: center; text-transform: uppercase; letter-spacing: 2px; margin-bottom: 5px;">Order Statement</h2>
                <p style="text-align: center; color: #888; font-size: 14px; margin-bottom: 30px;">Mirielle Jewelry - Fine Craftsmanship</p>

                <div style="margin-bottom: 25px; padding: 15px; background: #fafafa; border-radius: 8px; font-size: 13px; color: #555;">
                    <p style="margin: 5px 0;"><strong>Order ID:</strong> ${batchUuid}</p>
                    <p><strong>Payment:</strong> Verification via Screenshot Uploaded</p>
                </div>
                <div style="text-align:center;">
                   <p>View your uploaded receipt: <a href="${screenshotUrl}">Click Here</a></p>
                </div>

                <table style="width: 100%; border-collapse: collapse;">
                    <thead>
                        <tr style="background: #1a1a1a; color: #fff;">
                            <th style="padding: 12px; text-align: left; font-size: 13px; text-transform: uppercase;">Product</th>
                            <th style="padding: 12px; text-align: center; font-size: 13px; text-transform: uppercase;">Time</th>
                            <th style="padding: 12px; text-align: center; font-size: 13px; text-transform: uppercase;">Qty</th>
                            <th style="padding: 12px; text-align: right; font-size: 13px; text-transform: uppercase;">Subtotal</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${itemRows}
                    </tbody>
                </table>

                <div style="text-align: right; margin-top: 30px; border-top: 2px solid #ff0000; padding-top: 20px;">
                    <span style="font-size: 14px; color: #888; text-transform: uppercase; letter-spacing: 1px;">Amount Payable</span>
                    <h1 style="color: #1a1a1a; margin: 10px 0; font-size: 32px;">$${total.toFixed(2)}</h1>
                </div>

                <div style="margin-top: 40px; padding: 20px; border: 1px solid #ffeed7; border-radius: 8px; text-align: center;">
                    <p style="font-size: 14px; color: #444; margin: 0;">
                        Our team is currently verifying your transaction ID <strong>${transaction_id}</strong>. 
                        You will receive a notification once your jewelry is ready for dispatch.
                    </p>
                </div>

                <p style="text-align: center; font-size: 12px; color: #aaa; margin-top: 30px;">
                    &copy; 2026 Mirielle Jewelry. All rights reserved.
                </p>
            </div>
        </div>`
};

        await transporter.sendMail(mailOptions);
        await connection.commit();

        res.render('success2', { 
            message: `Checkout Successful! Transaction ID ${batchUuid} has been recorded.` 
        });

    } catch (err) {
        
        if (connection) await connection.rollback();
        res.status(500).send("Checkout Error: " + err.message);
    } finally {
        if (connection) connection.release();
    }
});


module.exports = {
  routes: router
};
