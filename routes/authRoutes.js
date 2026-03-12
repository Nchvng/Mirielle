require('dotenv').config();

const express = require('express');
const bcrypt = require('bcrypt');
const router = express();
const ejs = require('ejs')
const mysql = require('mysql2/promise'); 
const { v4: uuidv4 } = require('uuid');
const jwt = require('jsonwebtoken');
const path = require('path');
const crypto = require('crypto');
const nodemailer = require('nodemailer');


// Create a MySQL connection pool 
const pool = mysql.createPool({
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASS,
  database: process.env.DB_NAME,
});

// Create a transporter
const transporter = nodemailer.createTransport({
  service: 'Gmail',
  auth: {
    user: '@gmail.com',
    pass: ''
  }
});


// Define sendEmail function
const sendEmail = async (mailOptions) => {
  return transporter.sendMail(mailOptions);
};



router.get('/register', (req, res) => {
  res.render('register', { error: null, message: null });
});



router.post('/register', async (req, res) => {
    try {
        const { firstname, lastname, number, dob, email, password, repassword, address } = req.body;

        if (!firstname || !lastname || !number || !dob || !email || !password || !repassword || !address) {
            return res.render('register', { error: 'All fields are required.' });
        }

        const birthDate = new Date(dob);
        const age = new Date().getFullYear() - birthDate.getFullYear();
        if (age < 15 || age > 100) {
            return res.render('register', { error: 'You must be between 15 and 100 years old.' });
        }

        if (password !== repassword) {
            return res.render('register', { error: 'Passwords do not match.' });
        }

        const [existing] = await pool.query('SELECT * FROM users WHERE email = ? OR number = ?', [email, number]);
        if (existing.length > 0) {
            return res.render('register', { error: 'Email or Phone Number already registered.' });
        }

        const hashedPassword = await bcrypt.hash(password, 10);
        const userId = uuidv4();
        const verificationToken = crypto.randomBytes(32).toString('hex');

        await pool.query(
            'INSERT INTO users (id, firstname, lastname, number, dob, email, password, address, is_verified, verification_token) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', 
            [userId, firstname, lastname, number, dob, email, hashedPassword, address, 'PENDING', verificationToken]
        );

        const verificationLink = `http://localhost:7000/verify-email?token=${verificationToken}`;
        const mailOptions = {
            from: 'asks@gmail.com',
            to: email,
            subject: 'Verify Your Mirielle Jewelry Account',
            html: `
                <div style="font-family: sans-serif; background-color: #F1E9DE; padding: 20px; text-align: center;">
                    <h2 style="color: #ff0000;">Welcome to Mirielle!</h2>
                    <p>We are thrilled to inform you that you are now part of our community, and we are excited to have you with us.</p>
                    <p>Click the button below to verify your account. If you don't verify within 24 hours, your registration will be deleted.</p>
                    <a href="${verificationLink}" style="background-color: #ff0000; color: white; padding: 12px 25px; text-decoration: none; border-radius: 5px; display: inline-block; font-weight: bold;">Verify Account</a>
                </div>
            `
        };
        await sendEmail(mailOptions);

        res.render('success', { message: 'Success! Please check your email to verify your account.' });

    } catch (err) {
        console.error(err);
        res.status(500).send('Internal server error');
    }
});



// Verification Route: Handles the click from the email link
router.get('/verify-email', async (req, res) => {
    try {
        const { token } = req.query;

        if (!token) {
            return res.status(400).send('Invalid or missing verification token.');
        }

        const [users] = await pool.query('SELECT * FROM users WHERE verification_token = ?', [token]);

        if (users.length === 0) {
            return res.render('register', { error: 'Verification link is invalid or has expired.' });
        }

        const user = users[0];

        await pool.query(
            'UPDATE users SET is_verified = "ACCEPTED", verification_token = NULL WHERE id = ?',
            [user.id]
        );

        res.render('login', { 
            message: 'Email verified successfully! You can now log in.', 
            error: null 
        });

    } catch (err) {
        console.error(err);
        res.status(500).send('Internal server error during verification.');
    }
});

 

router.get('/login', (req, res) => {
  res.render('login', { error: null });
}); 


//Login Logic
router.post('/login', async (req, res) => {
    const { email, password } = req.body;
    try {
        if (!email || !password) return res.render('login', { error: 'All fields are required.' });

        const [users] = await pool.query('SELECT * FROM users WHERE email = ?', [email]);
        if (users.length === 0) return res.render('login', { error: 'Invalid email' });

        const user = users[0];

        // Check if acc is locked
        if (user.account_status === 'LOCKED') {
            return res.render('login', { error: 'Account locked. Please contact support.' });
        }

        // Check verification status
        if (user.is_verified !== 'ACCEPTED') {
            return res.render('login', { error: 'Account not verified.' });
        }

        // Check lockout time
        if (user.lockout_until && new Date() < new Date(user.lockout_until)) {
            const remainingTime = Math.ceil((new Date(user.lockout_until) - new Date()) / 60000);
            return res.render('login', { error: `Too many attempts. Try again in ${remainingTime} minutes.` });
        }

        const match = await bcrypt.compare(password, user.password);

        if (match) {
            await pool.query('UPDATE users SET login_attempts = 0, lockout_until = NULL WHERE id = ?', [user.id]);

            const code = Math.floor(100000 + Math.random() * 900000).toString();
            const expires = new Date(Date.now() + 10 * 60 * 1000);

            await pool.query(
                'UPDATE users SET login_code = ?, login_code_expires = ? WHERE id = ?', 
                [code, expires, user.id]
            );

            await sendEmail({
                to: user.email,
                subject: 'Login Verification Code',
                html: `
                <div style="font-family: sans-serif; background-color: #F1E9DE; padding: 40px 20px;">
                  <div style="background: white; padding: 30px; border-radius: 12px; max-width: 500px; margin: auto; box-shadow: 0 10px 30px rgba(0,0,0,0.05);">
                    <h2 style="color: #1a1a1a; text-align: center;">Verification Code</h2>
                    <p style="text-align: center; color: #555;">Use this code to complete your login:</p>
                    <h1 style="text-align: center; color: #ff0000; font-size: 40px; letter-spacing: 5px;">${code}</h1>
                    <p style="text-align: center; color: #888; font-size: 12px;">This code expires in 10 minutes.</p>
                  </div>
                </div>`
            });

            return res.render('verify-login', { email: user.email });

        } else {
            let currentAttempts = user.login_attempts || 0;
            let newAttempts = currentAttempts + 1;
            let lockoutTime = null;

            if (newAttempts >= 10) {
                lockoutTime = new Date(Date.now() + 10 * 60000);
                newAttempts = 0;
            }

            await pool.query(
                'UPDATE users SET login_attempts = ?, lockout_until = ? WHERE id = ?', 
                [newAttempts, lockoutTime, user.id]
            );

            return res.render('login', { 
                error: lockoutTime 
                    ? 'Too many failed attempts. Account locked for 10 minutes.' 
                    : `Invalid credentials. Attempts: ${newAttempts}/10.` 
            });
        }
    } catch (err) {
        
        res.status(500).send('Server error');
    }
});


//Verify Login Logic
router.post('/verify-login', async (req, res) => {
    try {
        const { email, code } = req.body;
        
        const [userRows] = await pool.query(
            'SELECT * FROM users WHERE email = ? AND login_code = ? AND login_code_expires > NOW()', 
            [email, code]
        );

        if (userRows.length === 0) {
            return res.render('verify-login', { email, error: 'Invalid or expired code.' });
        }

        const user = userRows[0];

        
        await pool.query('UPDATE users SET login_code = NULL, login_code_expires = NULL WHERE id = ?', [user.id]);

        
        const currentTokenVersion = user.token_version || 0;

        const token = jwt.sign(
            { 
                id: user.id, 
                role: user.access, 
                tokenVersion: currentTokenVersion 
            }, 
            process.env.JWT_SECRET, 
            { expiresIn: '30d' }
        );

        
        res.cookie('token', token, { 
            httpOnly: true, 
            path: '/', 
            maxAge: 30 * 24 * 60 * 60 * 1000 
        });

        return res.redirect('/shop');
        
    } catch (err) {
        
        return res.render('verify-login', { email: req.body.email, error: 'An error occurred during verification.' });
    }
});


// Logout route
router.get('/logout', (req, res) => {
  res.clearCookie('token');
  req.user = null;
  res.redirect('/login');
});


router.get('/forgot-password', (req, res) => {
  res.render('forgot-password', { error: null, message: null });
});


// Forgot Password Route
router.post('/forgot-password', async (req, res) => {
    const { email } = req.body;

    if (!email) {
        return res.status(400).json({ error: 'Email is required.' });
    }

    const [user] = await pool.query('SELECT * FROM users WHERE email = ?', [email]);
    if (!user || user.length === 0) {
        return res.status(404).json({ error: 'No user found with that email.' });
    }

    const token = crypto.randomBytes(20).toString('hex');

await pool.query('UPDATE users SET reset_password_token = ?, reset_password_expires = ? WHERE email = ?', [
    token,
    new Date(Date.now() + 3600000),
    email
]);


const mailOptions = {
  from: 'your-email@example.com',
  to: email,
  subject: 'Password Reset Request',
  html: `
    <div style="font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; background-color: #F1E9DE; padding: 40px 20px;">
    <div style="background: white; padding: 30px; border-radius: 12px; max-width: 700px; margin: auto; box-shadow: 0 10px 30px rgba(0,0,0,0.05);">
        
        <h2 style="color: #1a1a1a; text-align: center; text-transform: uppercase; letter-spacing: 2px; margin-bottom: 5px;">Password Reset</h2>
        <p style="text-align: center; color: #888; font-size: 14px; margin-bottom: 30px;">Mirielle Jewelry - Secure Account Access</p>

        <div style="margin-bottom: 25px; padding: 20px; background: #fafafa; border-radius: 8px; font-size: 14px; color: #555; text-align: center;">
            <p>You requested a password reset for your Mirielle account.</p>
            <p>If you did not make this request, please ignore this email.</p>
        </div>

        <div style="text-align: center; margin: 30px 0;">
            <a href="http://localhost:5000/reset/${token}" 
               style="display: inline-block; padding: 12px 25px; background-color: #1a1a1a; color: #ffffff; text-decoration: none; border-radius: 6px; font-weight: bold; text-transform: uppercase; letter-spacing: 1px;">
               Reset Password
            </a>
        </div>

        <p style="text-align: center; font-size: 12px; color: #aaa; margin-top: 40px; border-top: 1px solid #eee; padding-top: 20px;">
            &copy; 2026 Mirielle Jewelry. All rights reserved.
        </p>
    </div>
</div>
  `
};

    await sendEmail(mailOptions);
    res.status(200).json({ message: 'An email has been sent with further instructions.' });
});


// GET Reset Password Page
router.get('/reset/:token', async (req, res) => {
    const { token } = req.params;

    const [user] = await pool.query('SELECT * FROM users WHERE reset_password_token = ? AND reset_password_expires > ?', [token, new Date()]);
    if (!user || user.length === 0) {
        return res.status(400).send('Invalid or expired token.');
    }

    res.render('reset', { token, error: null });
});


router.post('/reset-password', async (req, res) => {
    const { newPassword, token } = req.body;

    if (!newPassword || !token) {
        return res.status(400).json({ error: 'New password and token are required.' });
    }
    if (newPassword.length < 8) {
        return res.status(400).json({ error: 'Password must be at least 8 characters long.' });
    }

    const [user] = await pool.query('SELECT * FROM users WHERE reset_password_token = ? AND reset_password_expires > ?', [token, new Date()]);
    if (!user || user.length === 0) {
        return res.status(400).json({ error: 'Invalid or expired token.' });
    }

    const hashedPassword = await bcrypt.hash(newPassword, 10);

    await pool.query('UPDATE users SET password = ?, reset_password_token = NULL, reset_password_expires = NULL WHERE email = ?', [
        hashedPassword,
        user[0].email
    ]);

    res.redirect('/login'); 
});


module.exports = {
  routes: router
};
