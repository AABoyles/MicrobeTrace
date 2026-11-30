// Spreadsheets and zip files, loaded the first time one is read or written
// (MT.loadLibrary('xlsx') in src/export.js; #324).
import JSZip from 'jszip';
// SheetJS from npm, as @e965/xlsx: SheetJS publishes only to its own CDN, and this
// republishes those builds unchanged (0.20.3's code is byte-identical to the CDN tarball).
import * as XLSX from '@e965/xlsx';

globalThis.JSZip = JSZip;
globalThis.XLSX = XLSX;
