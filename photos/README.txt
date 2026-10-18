BULK PHOTO UPLOAD
-----------------
1. Make one folder per product inside this "photos" folder. The folder name must be the product's slug
   (the URL name, e.g. himalayan-pashmina-shawl). Admin > Products shows each product; its slug is on the edit page.
2. Put that product's photos inside. Name each photo after its colour plus a number:
       burgundy-1.jpg   burgundy-2.jpg   ivory-1.jpg   all-1.jpg
   - The colour must match one of the product's colours (not case-sensitive).
   - "all-1.jpg" (or just "1.jpg") shows for every colour.
   - JPG, PNG, WebP or AVIF, each up to 5 MB.
3. Test first:   npm run photos -- --dry-run
4. Upload:       npm run photos
   To also remove the grey "SAMPLE IMAGE" placeholders on those products:   npm run photos -- --replace-sample
Running it again is safe: photos already uploaded are skipped.
