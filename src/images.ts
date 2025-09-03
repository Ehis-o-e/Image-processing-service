
import type { Request, Response } from 'express';
import express from 'express';
import prisma from './database/prisma.js';
import { authenticateToken } from './middleware/auth.js';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { v4 as uuidv4 } from 'uuid';
import sharp from 'sharp';


const router = express.Router();

// Create uploads directory if it doesn't exist
const uploadsDir = 'uploads';
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

// Configure multer for file uploads
const storage = multer.memoryStorage(); // Store in memory temporarily
const upload = multer({
  storage,
  limits: {
    fileSize: 10 * 1024 * 1024, // 10MB limit
  },
  fileFilter: (req, file, cb) => {
    // Only allow image files
    const allowedMimes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
    if (allowedMimes.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Only image files are allowed'));
    }
  },
});

// Upload image endpoint
router.post('/images', authenticateToken, upload.single('image'), async (req: Request, res: Response) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No image file provided' });
    }

    const userId = (req as any).userId; // From auth middleware
    
    // Generate unique filename
    const fileExtension = path.extname(req.file.originalname);
    const uniqueFilename = `${uuidv4()}${fileExtension}`;
    const filePath = path.join(uploadsDir, uniqueFilename);

    // Get image metadata using Sharp
    const metadata = await sharp(req.file.buffer).metadata();
    
    // Save file to disk
    await sharp(req.file.buffer).toFile(filePath);

    // Save image info to database
    const image = await prisma.image.create({
      data: {
        filename: uniqueFilename,
        originalUrl: `/uploads/${uniqueFilename}`,
        mimeType: req.file.mimetype,
        size: req.file.size,
        width: metadata.width || null,
        height: metadata.height || null,
        userId: userId,
      },
      select: {
        id: true,
        filename: true,
        originalUrl: true,
        mimeType: true,
        size: true,
        width: true,
        height: true,
        uploadedAt: true,
      }
    });

    res.status(201).json({
      message: 'Image uploaded successfully',
      image
    });

  } catch (error) {
    console.error('Upload error:', error);
    res.status(500).json({ error: 'Failed to upload image' });
  }
});

// Get user's images (paginated)
router.get('/images', authenticateToken, async (req: Request, res: Response) => {
  try {
    const userId = (req as any).userId;
    const page = parseInt(req.query.page as string) || 1;
    const limit = parseInt(req.query.limit as string) || 10;
    const skip = (page - 1) * limit;

    const images = await prisma.image.findMany({
      where: { userId },
      select: {
        id: true,
        filename: true,
        originalUrl: true,
        mimeType: true,
        size: true,
        width: true,
        height: true,
        uploadedAt: true,
      },
      orderBy: { uploadedAt: 'desc' },
      skip,
      take: limit,
    });

    const totalImages = await prisma.image.count({
      where: { userId }
    });

    res.json({
      images,
      pagination: {
        page,
        limit,
        total: totalImages,
        totalPages: Math.ceil(totalImages / limit)
      }
    });

  } catch (error) {
    console.error('Get images error:', error);
    res.status(500).json({ error: 'Failed to retrieve images' });
  }
});

// Get specific image
router.get('/images/:id', authenticateToken, async (req: Request, res: Response) => {
  try {
    const userId = (req as any).userId;
    const imageId = req.params.id;

    if (!imageId || typeof imageId !== 'string') {
      return res.status(400).json({ error: 'Image ID is required and must be a string' });
    }

    const image = await prisma.image.findFirst({
      where: {
        id: imageId as string,
        userId: userId
      },
      select: {
        id: true,
        filename: true,
        originalUrl: true,
        mimeType: true,
        size: true,
        width: true,
        height: true,
        uploadedAt: true,
      }
    });

    if (!image) {
      return res.status(404).json({ error: 'Image not found' });
    }

    res.json({ image });

  } catch (error) {
    console.error('Get image error:', error);
    res.status(500).json({ error: 'Failed to retrieve image' });
  }
});


// Transform image endpoint
router.post('/images/:id/transform', authenticateToken, async (req: Request, res: Response) => {
  try {
    const userId = (req as any).userId;
    const imageId = req.params.id;

      if (!imageId || typeof imageId !== 'string') {
      return res.status(400).json({ error: 'Image ID is required and must be a string' });
    }
    // Supported transformations
    const {
      resize,     // { width?: number, height?: number, fit?: 'cover' | 'contain' | 'fill' | 'inside' | 'outside' }
      crop,       // { width: number, height: number, left?: number, top?: number }
      rotate,     // number (degrees)
      flip,       // 'horizontal' | 'vertical' | 'both'
      format,     // 'jpeg' | 'png' | 'webp'
      quality     // number (1-100)
    } = req.body;

    // Validate image exists and belongs to user
    const originalImage = await prisma.image.findFirst({
      where: {
        id: imageId,
        userId: userId
      }
    });

    if (!originalImage) {
      return res.status(404).json({ error: 'Image not found' });
    }

    // Build file path
    const originalPath = path.join(uploadsDir, originalImage.filename);

    // Check if original file exists
    if (!fs.existsSync(originalPath)) {
      return res.status(404).json({ error: 'Original image file not found' });
    }

    // Start Sharp pipeline
    let sharpPipeline = sharp(originalPath);

    // Apply transformations in order
    if (resize) {
      const resizeOptions: any = {};
      if (resize.width) resizeOptions.width = resize.width;
      if (resize.height) resizeOptions.height = resize.height;
      if (resize.fit) resizeOptions.fit = resize.fit;
      
      sharpPipeline = sharpPipeline.resize(resizeOptions);
    }

    if (crop) {
      sharpPipeline = sharpPipeline.extract({
        width: crop.width,
        height: crop.height,
        left: crop.left || 0,
        top: crop.top || 0
      });
    }

    if (rotate) {
      sharpPipeline = sharpPipeline.rotate(rotate);
    }

    if (flip) {
      if (flip === 'horizontal' || flip === 'both') {
        sharpPipeline = sharpPipeline.flop();
      }
      if (flip === 'vertical' || flip === 'both') {
        sharpPipeline = sharpPipeline.flip();
      }
    }

    // Apply format and quality
    const outputFormat = format || 'jpeg';
    const outputQuality = quality || 85;

    switch (outputFormat) {
      case 'jpeg':
        sharpPipeline = sharpPipeline.jpeg({ quality: outputQuality });
        break;
      case 'png':
        sharpPipeline = sharpPipeline.png({ quality: outputQuality });
        break;
      case 'webp':
        sharpPipeline = sharpPipeline.webp({ quality: outputQuality });
        break;
      default:
        sharpPipeline = sharpPipeline.jpeg({ quality: outputQuality });
    }

    // Process the image
    const processedBuffer = await sharpPipeline.toBuffer();
    const metadata = await sharp(processedBuffer).metadata();

    // Generate filename for transformed image
    const transformedFilename = `${uuidv4()}_transformed.${outputFormat}`;
    const transformedPath = path.join(uploadsDir, transformedFilename);

    // Save transformed image
    await fs.writeFileSync(transformedPath, processedBuffer);

    // Create transformation record in database
    const transformedImage = await prisma.image.create({
      data: {
        filename: transformedFilename,
        originalUrl: `/uploads/${transformedFilename}`,
        mimeType: `image/${outputFormat}`,
        size: processedBuffer.length,
        width: metadata.width || null,
        height: metadata.height || null,
        userId: userId,
        // You might want to add a field to link this to the original image
        // originalImageId: imageId (if you add this field to your schema)
      },
      select: {
        id: true,
        filename: true,
        originalUrl: true,
        mimeType: true,
        size: true,
        width: true,
        height: true,
        uploadedAt: true,
      }
    });

    res.status(201).json({
      message: 'Image transformed successfully',
      originalImage: {
        id: originalImage.id,
        filename: originalImage.filename
      },
      transformedImage,
      transformations: {
        resize,
        crop,
        rotate,
        flip,
        format: outputFormat,
        quality: outputQuality
      }
    });

  } catch (error) {
    console.error('Transform error:', error);
    res.status(500).json({ error: 'Failed to transform image' });
  }
});

// Add this to your images.ts file after the other routes

// Delete image endpoint
router.delete('/images/:id', authenticateToken, async (req: Request, res: Response) => {
  try {
    const userId = (req as any).userId;
    const imageId = req.params.id;

    if (!imageId) {
      return res.status(400).json({ error: 'Image ID is required' });
    }

    // Find and verify ownership
    const image = await prisma.image.findFirst({
      where: {
        id: imageId,
        userId: userId
      }
    });

    if (!image) {
      return res.status(404).json({ error: 'Image not found' });
    }

    // Delete file from filesystem
    const filePath = path.join(uploadsDir, image.filename);
    try {
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    } catch (fileError) {
      console.error('Error deleting file:', fileError);
      // Continue with database deletion even if file deletion fails
    }

    // Delete from database
    await prisma.image.delete({
      where: { id: imageId }
    });

    res.json({
      message: 'Image deleted successfully',
      deletedImage: {
        id: image.id,
        filename: image.filename
      }
    });

  } catch (error) {
    console.error('Delete error:', error);
    res.status(500).json({ error: 'Failed to delete image' });
  }
});
export default router;