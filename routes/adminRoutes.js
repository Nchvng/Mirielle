const express = require('express');
const router = express.Router();
const mysql = require('mysql2/promise');
const jwt = require('jsonwebtoken');
const multer = require('multer');
const B2 = require('backblaze-b2');
const nodemailer = require('nodemailer');
const { v4: uuidv4 } = require('uuid');
const { gatekeeper } = require('../middleware/auth');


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



// Create a transporter
const transporter = nodemailer.createTransport({
  service: 'Gmail', // or any other email service you use
  auth: {
    user: 'asks@gmail.com',
    pass: 'znad cppk dqjp bqno'
  }
});


router.get('/admin', gatekeeper(true, ['admin', 'manager']), async (req, res) => {    
    try {
        //Fetch Transactions
        const [allOrders] = await pool.query(`
            SELECT o.*, u.firstname, u.lastname, u.number, u.email, o.updated_at
            FROM orders o
            JOIN users u ON o.user_id = u.id
            WHERE o.status IN ('PENDING', 'COMPLETED', 'CANCELLED')
            ORDER BY o.updated_at DESC
        `);

        const grouped = {};      // For Pending transactions
        const transactions = {}; // For Completed/Cancelled transactions

        allOrders.forEach(o => {
            const target = (o.status === 'PENDING') ? grouped : transactions;
            
            if (!target[o.transaction_id]) {
                target[o.transaction_id] = { ...o, items: [], total_bill: 0 };
            }
            target[o.transaction_id].items.push({
                product_name: o.product_name,
                quantity: o.quantity,
                subtotal: o.price * o.quantity
            });
            target[o.transaction_id].total_bill += (o.price * o.quantity);
        });

 
        //Fetch Users
        const [users] = await pool.query('SELECT id, firstname, lastname, email, number, address, access, account_status FROM users');

        res.render('admin_panel', { 
            grouped, 
            transactions, 
            userList: users,
            user: req.user 
        });
    } catch (err) { 
        
        res.status(500).send("An internal error occurred. Our team has been notified.");
    }
});


router.post('/admin/update-role/:id', gatekeeper(true, ['admin']), async (req, res) => {
    const { id } = req.params;
    const { newRole } = req.body;

    try {
        await pool.query(
            'UPDATE users SET access = ?, token_version = token_version + 1 WHERE id = ?', 
            [newRole, id]
        );
        res.redirect('/admin');
    } catch (err) {
        console.error("Role Update Error:", err);
        res.status(500).send("Error updating role");
    }
});


// Admin can lock any user
router.post('/admin/lock-user/:id', gatekeeper(true, ['admin', 'manager']), async (req, res) => {
    try {
        const targetUserId = req.params.id;
        
        // 1. Fetch the target user to check their role
        const [users] = await pool.query('SELECT access FROM users WHERE id = ?', [targetUserId]);
        if (users.length === 0) return res.status(404).send('User not found');
        
        const targetUser = users[0];

        // 2. Prevent locking admin
        if (targetUser.access === 'admin' && req.user.role !== 'admin') {
            return res.status(403).send('Unauthorized: You cannot lock an admin.');
        }

        // 3. Perform Lock
        await pool.query('UPDATE users SET account_status = "LOCKED" WHERE id = ?', [targetUserId]);
        res.redirect('/admin');
    } catch (err) {
        
        res.status(500).send("An internal error occurred. Our team has been notified.");
    }
});




router.post('/admin/unlock-user/:id', gatekeeper(true, ['admin', 'manager']), async (req, res) => {
    try {
        await pool.query('UPDATE users SET account_status = "ACTIVE", login_attempts = 0 WHERE id = ?', [req.params.id]);
        res.redirect('/admin');
    } catch (err) {
        res.status(500).send('Error unlocking user');
    }
});



// Update specific transaction to COMPLETED
router.post('/admin/update-order/:transactionId/:status', gatekeeper(true, ['admin', 'manager']), async (req, res) => {
    const { transactionId, status } = req.params;

    try {
        // 1. Fetch Customer info (email and name)
        const [orderData] = await pool.query(`
            SELECT u.email, u.firstname 
            FROM orders o 
            JOIN users u ON o.user_id = u.id 
            WHERE o.transaction_id = ? 
            LIMIT 1`, [transactionId]);

        if (orderData.length === 0) return res.status(404).send("Order not found");

        const { email, firstname } = orderData[0];

        // 2. Update the Database status
        await pool.query('UPDATE orders SET status = ? WHERE transaction_id = ?', [status, transactionId]);

        // 3. Email Logic
        let mailOptions = {
            from: 'asks@gmail.com',
            to: email,
            subject: '',
            html: ''
        };

const emailContainer = (content) => `
<div style="font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; background-color: #F1E9DE; padding: 40px 20px;">
    <div style="background: white; padding: 30px; border-radius: 12px; max-width: 700px; margin: auto; box-shadow: 0 10px 30px rgba(0,0,0,0.05);">
        <h1 style="color: #1a1a1a; text-align: center; text-transform: uppercase; letter-spacing: 2px; margin-bottom: 5px;">Mirielle Jewelry</h1>
        <hr style="border: 0; border-top: 1px solid #eee; margin: 20px 0;">
        ${content}
        <p style="text-align: center; font-size: 12px; color: #aaa; margin-top: 30px;">
            &copy; 2026 Mirielle Jewelry. All rights reserved.
        </p>
    </div>
</div>`;

if (status === 'COMPLETED') {
    mailOptions.subject = 'Order Approved - Mirielle Jewelry';
    mailOptions.html = emailContainer(`
        <h2 style="color: #28a745; text-align: center;">Order Approved!</h2>
        <p style="color: #333; line-height: 1.6;">Hello ${firstname},</p>
        <p style="color: #333; line-height: 1.6;">Great news! Your transaction <strong>${transactionId}</strong> has been successfully verified.</p>
        <div style="background: #e8f5e9; padding: 15px; border-radius: 8px; text-align: center; margin: 20px 0;">
            <p style="margin: 0; color: #2e7d32;">A member of our team will contact you shortly to arrange the dispatch of your jewelry.</p>
        </div>
    `);
} 
else if (status === 'CANCELLED') {
    mailOptions.subject = 'Order Rejected - Payment Issue';
    mailOptions.html = emailContainer(`
        <h2 style="color: #ff0000; text-align: center;">Transaction Rejected</h2>
        <p style="color: #333; line-height: 1.6;">Hello ${firstname},</p>
        <p style="color: #333; line-height: 1.6;">We regret to inform you that your transaction <strong>${transactionId}</strong> could not be verified.</p>
        <div style="background-color: #FFF0F0; padding: 15px; border-radius: 8px; border: 1px solid #ff0000; margin: 20px 0;">
            <p style="margin: 0; color: #333;"><strong>Reason:</strong> Unverifiable payment proof.</p>
            <p style="margin: 10px 0 0 0; color: #555;">Please contact our support team or try uploading a clearer image of your payment receipt.</p>
        </div>
    `);
}

        // Only send email if it's one of these two statuses
        if (status === 'COMPLETED' || status === 'CANCELLED') {
            await transporter.sendMail(mailOptions);
        }

        res.redirect('/admin?statusUpdated=' + status);

    } catch (err) {
        console.error("Admin Update Error:", err);
        res.status(500).send("Update failed");
    }
});




// Insert New Product with Photo
router.post('/admin/add-product', gatekeeper(true, ['admin', 'manager']), upload.single('productImage'), async (req, res) => {
    try {
        const { name, color, price, stock, type, gender, description } = req.body;
        
        // 1. GENERATE THE UUID MANUALLY
        const productId = uuidv4(); 

        // 2. Upload to Backblaze
        await b2.authorize();
        const uploadUrl = await b2.getUploadUrl({ bucketId: process.env.B2_BUCKET_ID });
        const fileName = `products/${Date.now()}-${req.file.originalname}`;
        await b2.uploadFile({
            uploadUrl: uploadUrl.data.uploadUrl,
            uploadAuthToken: uploadUrl.data.authorizationToken,
            fileName: fileName,
            data: req.file.buffer,
        }); 
        const imageUrl = `https://f005.backblazeb2.com/file/${process.env.B2_BUCKET_NAME}/${fileName}`;

        // 3. INSERT include the ID column now
        await pool.query(
            'INSERT INTO products (id, name, color, price, stock_quantity, type, gender, description, image_url) VALUES (?,?,?,?,?,?,?,?,?)',
            [productId, name, color, price, stock, type, gender, description, imageUrl]
        );

        res.redirect('/admin?success=ProductAdded');
    } catch (err) { 
        console.error(err);
        res.status(500).send("Error adding product: " + err.message); 
    }
});


// Update Product
router.post('/admin/product/:id', upload.single('productImage'), async (req, res) => {

    const { id } = req.params;
    const { name, price, description, stock_quantity, type, gender, color } = req.body;

    try {
        // 1. Get current product data to have the existing image URL as a fallback
        const [currentProduct] = await pool.query('SELECT image_url FROM products WHERE id = ?', [id]);
        if (currentProduct.length === 0) return res.status(404).send('Product not found');
        
        let imageUrl = currentProduct[0].image_url; // Default to existing image

        // 2. Check if a NEW file was uploaded
        if (req.file) {
            await b2.authorize();
            const uploadUrl = await b2.getUploadUrl({ bucketId: process.env.B2_BUCKET_ID });
            const fileName = `products/${Date.now()}-${req.file.originalname}`;
            
            await b2.uploadFile({
                uploadUrl: uploadUrl.data.uploadUrl,
                uploadAuthToken: uploadUrl.data.authorizationToken,
                fileName: fileName,
                data: req.file.buffer,
            });

            // Update imageUrl variable with the NEW Backblaze link
            imageUrl = `https://f005.backblazeb2.com/file/${process.env.B2_BUCKET_NAME}/${fileName}`;
        }

        // 3. Update Database (imageUrl will either be the NEW one or the OLD one)
        await pool.query(
            'UPDATE products SET name = ?, price = ?, description = ?, image_url = ?, stock_quantity = ?, type = ?, gender = ?, color = ? WHERE id = ?',
            [name, price, description, imageUrl, stock_quantity, type, gender, color, id]
        );

        res.redirect(`/product/${id}`);
    } catch (err) {
        console.error("Update Error:", err);
        res.status(500).send('Server Error');
    }
});


// Delete Product
router.get('/admin/product/delete/:id', async (req, res) => {

    const { id } = req.params;
    try {
        await pool.query('DELETE FROM products WHERE id = ?', [id]);
        res.redirect('/shop'); // Redirect to gallery/shop page
    } catch (err) {
        console.error(err);
        res.status(500).send('Database error');
    }
});



module.exports = {
  routes: router
};
