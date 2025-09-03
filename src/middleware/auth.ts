import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';

export const authenticateToken = (req: Request, res: Response, next: NextFunction) => {
  // Get the token from the request header
  const authHeader = req.headers.authorization;
  
  // Check if Authorization header exists and starts with "Bearer "
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'No token provided' });
  }
  
  // Extract just the token part (remove "Bearer ")
  const token = authHeader.replace('Bearer ', '');
  
  try {
    // Check if token is valid using our secret key
    const decoded = jwt.verify(token, process.env.JWT_SECRET as string) as any;
    
    // Add userId to request object so routes can access it
    (req as any).userId = decoded.userId;
    
    next(); // Continue to the actual route
  } catch (error) {
    return res.status(401).json({ error: 'Invalid token' });
  }
};