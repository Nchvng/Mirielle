require('dotenv').config();

const express = require('express');
const router = express();
const ejs = require('ejs')
const mysql = require('mysql2/promise'); 
const jwt = require('jsonwebtoken');
const axios = require('axios');
const { gatekeeper } = require('../middleware/auth');
const multer = require('multer');
const B2 = require('backblaze-b2');
const bcrypt = require('bcrypt');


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



router.get('/trending', gatekeeper(false), async (req, res) => {
  const [movies] = await pool.query('SELECT * FROM movies WHERE trending = 1 ORDER BY updated_at');
  const [series] = await pool.query('SELECT * FROM series WHERE trending = 1 ORDER BY updated_at');

  // Combine results and mark their type
  const trendingMovies = [
    ...movies.map(movie => ({ ...movie, type: 'movie' })),
    ...series.map(serie => ({ ...serie, type: 'series' }))
  ];

  trendingMovies.sort((a, b) => b.updated_at - a.updated_at);

  // Limit to top 48 entries
  const top48 = trendingMovies.slice(0, 48);

  res.render('trending', { trendingMovies: top48, user: req.user }); 
});


router.get('/popular', gatekeeper(false), async (req, res) => {
  // Get movies and series ordered by rate
  const [movies] = await pool.query('SELECT * FROM movies ORDER BY rate DESC');
  const [series] = await pool.query('SELECT * FROM series ORDER BY rate DESC');

  // Combine results and mark their type
  const popularMovies = [
    ...movies.map(movie => ({ ...movie, type: 'movie' })),
    ...series.map(serie => ({ ...serie, type: 'series' }))
  ];

  // Sort combined results by rate
  popularMovies.sort((a, b) => b.rate - a.rate);

  // Limit to top 48 entries
  const top48 = popularMovies.slice(0, 48);

  // Render the popular view with limited results
  res.render('popular', { popularMovies: top48, user: req.user});
});


router.get('/latest', gatekeeper(false), async (req, res) => {
  const [movies] = await pool.query('SELECT * FROM movies ORDER BY release_date');
  const [series] = await pool.query('SELECT * FROM series ORDER BY release_date');

  // Combine results and mark their type
  const latestMovies = [
    ...movies.map(movie => ({ ...movie, type: 'movie' })),
    ...series.map(serie => ({ ...serie, type: 'series' }))
  ];

  latestMovies.sort((a, b) => b.updated_at - a.updated_at);

  // Limit to top 48 entries
  const top48 = latestMovies.slice(0, 48);

  res.render('latest', { latestMovies: top48, user: req.user }); 
});


router.get('/search', gatekeeper(false), async (req, res) => {
    try {
        const { query, minPrice, maxPrice } = req.query;
        let products = [];

        if (query) {
            // Build dynamic SQL query
            let sql = `SELECT * FROM products WHERE (name LIKE ? OR description LIKE ? OR color LIKE ? OR type LIKE ?)`;
            let params = [`%${query}%`, `%${query}%`, `%${query}%`, `%${query}%`];

            if (minPrice) { sql += ' AND price >= ?'; params.push(minPrice); }
            if (maxPrice) { sql += ' AND price <= ?'; params.push(maxPrice); }

            [products] = await pool.query(sql, params);
        }

        res.render('search', { 
            products, 
            searchQuery: query || '', 
            minPrice: minPrice || '', 
            maxPrice: maxPrice || '',
            user: req.user 
        });
    } catch (err) {
        
        res.status(500).send('Error performing search');
    }
});


router.get('/wishlist', gatekeeper(true), async (req, res) => {
    try {
        const [wishlistItems] = await pool.query(`
            SELECT p.* FROM products p
            JOIN wishlist w ON p.id = w.product_id
            WHERE w.user_id = ?`, 
            [req.user.id]
        );
        res.render('wishlist', { products: wishlistItems, user: req.user });
    } catch (err) {
        
        res.status(500).send('Server Error');
    }
});


router.post('/wishlist/remove', gatekeeper(true), async (req, res) => {
    try {
        const { productId } = req.body;
        await pool.query('DELETE FROM wishlist WHERE user_id = ? AND product_id = ?', [req.user.id, productId]);
        res.json({ success: true });
    } catch (err) {
        
        res.status(500).json({ success: false });
    }
});


router.get('/profile', gatekeeper(true), async (req, res) => {
    try {      
        // 1. Fetch User Details
        const [users] = await pool.query(
            'SELECT firstname, lastname, email, number, address, access, DATE_FORMAT(dob, "%Y-%m-%d") as dob, profile_picture FROM users WHERE id = ?', 
            [req.user.id]
        );
        
        if (!users || users.length === 0) return res.status(404).send("User profile not found.");

        // 2. Fetch User Transactions (Pending, Completed, and Cancelled)
        const [allOrders] = await pool.query(`
            SELECT o.*, u.firstname, u.lastname, u.number, u.email, o.updated_at
            FROM orders o
            JOIN users u ON o.user_id = u.id
            WHERE o.user_id = ? AND o.status IN ('PENDING', 'COMPLETED', 'CANCELLED')
            ORDER BY o.created_at DESC
        `, [req.user.id]);

        // 3. Grouping logic for the user's view
        const userTransactions = {}; 

        allOrders.forEach(o => {
            if (!userTransactions[o.transaction_id]) {
                userTransactions[o.transaction_id] = { ...o, items: [], total_bill: 0 };
            }
            userTransactions[o.transaction_id].items.push({
                product_name: o.product_name,
                quantity: o.quantity,
                subtotal: o.price * o.quantity
            });
            userTransactions[o.transaction_id].total_bill += (o.price * o.quantity);
        });

        res.render('profile', { 
            user: users[0], 
            transactions: userTransactions 
        });
    } catch (err) {
        
        res.status(500).send("Error loading profile");
    }
});


router.post('/profile/update', gatekeeper(true), upload.single('profilePic'), async (req, res) => {
    const { firstname, lastname, number, address, dob, existingPic } = req.body;
    let profilePic = existingPic; 

    try {
        if (req.file) {
            await b2.authorize();
            const fileName = `profiles/${Date.now()}-${req.file.originalname}`;
            const uploadUrl = await b2.getUploadUrl({ bucketId: process.env.B2_BUCKET_ID });
            await b2.uploadFile({
                uploadUrl: uploadUrl.data.uploadUrl,
                uploadAuthToken: uploadUrl.data.authorizationToken,
                fileName: fileName,
                data: req.file.buffer,
            });
            profilePic = `https://f005.backblazeb2.com/file/${process.env.B2_BUCKET_NAME}/${fileName}`;
        } else if (existingPic === 'REMOVE') {
            profilePic = '/Home/placeholder-receipt.jpg';
        }

        await pool.query(
            'UPDATE users SET firstname=?, lastname=?, number=?, address=?, profile_picture=?, dob=? WHERE id=?',
            [firstname, lastname, number, address, profilePic, dob, req.user.id]
        );
        
        res.redirect('/profile');
    } catch (err) {
        
        res.status(500).send("Error updating profile");
    }
});


router.post('/profile/change-password', gatekeeper(true), async (req, res) => {
    const { currentPassword, newPassword, confirmPassword } = req.body;
    
    const [user] = await pool.query('SELECT password FROM users WHERE id = ?', [req.user.id]);
    
    const isMatch = await bcrypt.compare(currentPassword, user[0].password);
    if (!isMatch) return res.status(400).send("Current password incorrect.");
    
    if (newPassword !== confirmPassword) return res.status(400).send("Passwords do not match.");
    
    const hashedNew = await bcrypt.hash(newPassword, 10);
    await pool.query('UPDATE users SET password = ? WHERE id = ?', [hashedNew, req.user.id]);
    
    res.redirect('/profile?msg=PasswordUpdated');
});



router.get('/about-us', gatekeeper(false), (req, res) => {
  res.render('about', { error: null, message: null, user: req.user });
});


router.get('/contact', gatekeeper(false), (req, res) => {
  res.render('contact', { error: null, message: null, user: req.user });
});


router.get('/Terms_and_Conditions', gatekeeper(false), (req, res) => {
  res.render('terms', { error: null, message: null, user: req.user }); // Pass error as null
});


router.get('/Privacy_Policy', gatekeeper(false), (req, res) => {
  res.render('privacy', { error: null, message: null, user: req.user }); // Pass error as null
});



module.exports = {
  routes: router
};