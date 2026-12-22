-- Add CANCELLED status for dismissed/cancelled Razorpay Standard Checkout orders
ALTER TYPE "PaymentStatus" ADD VALUE IF NOT EXISTS 'CANCELLED';
