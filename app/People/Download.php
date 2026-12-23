<?php

namespace App\People;

use App\Audit\Audit;
use App\Models\Course;
use App\Support\Csv;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Http\Response;
use Illuminate\Routing\Middleware\ThrottleRequests;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\StreamedResponse;
use ZipArchive;

/** Turns a table into a file. Every cell is text or a number, never a formula. */
final class Download
{
    public const FORMATS = ['csv' => 'Comma separated values (.csv)', 'xlsx' => 'Microsoft Excel (.xlsx)', 'html' => 'HTML table', 'json' => 'JSON'];

    /**
     * Every file with data of people starts here, from a page or a Livewire button: it counts for the "download" limit,
     * together with the pages that have it as middleware, and it is in the log. The name must end in ".downloaded".
     *
     * @param  array<string, mixed>  $data
     */
    public static function start(string $event, ?Model $subject = null, ?Course $course = null, array $data = []): void
    {
        app(ThrottleRequests::class)->handle(request(), fn () => new Response, 'download');
        Audit::log($event, $subject, $course, $data);
    }

    /**
     * @param  list<string>  $head
     * @param  iterable<list<string|int|float|null>>  $rows
     */
    public static function table(string $format, string $name, array $head, iterable $rows): StreamedResponse
    {
        abort_unless(isset(self::FORMATS[$format]), 422);

        [$write, $type] = match ($format) {
            'csv' => [fn () => self::csv($head, $rows), 'text/csv; charset=UTF-8'],
            'xlsx' => [fn () => self::xlsx($head, $rows), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
            'html' => [fn () => self::html($name, $head, $rows), 'text/html; charset=UTF-8'],
            'json' => [fn () => print json_encode(array_map(fn (array $row) => array_combine($head, $row), [...$rows]), JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT | JSON_THROW_ON_ERROR), 'application/json'],
        };

        return response()->streamDownload($write, Str::slug($name).'.'.$format, ['Content-Type' => $type]);
    }

    private static function csv(array $head, iterable $rows): void
    {
        $out = fopen('php://output', 'w');
        fwrite($out, "\xEF\xBB\xBF"); // Excel reads the file as UTF-8 only with this mark.

        foreach ([$head, ...$rows] as $row) {
            // A quote in front stops a spreadsheet from running a name or title as a formula. A dash alone is no formula,
            // except in the first cell: a reader that splits at semicolons joins it with the cells after it.
            fputcsv($out, array_map(fn ($cell, int $i) => $i === 0 || (is_string($cell) && $cell !== '-') ? Csv::cell((string) $cell) : (string) $cell, $row, array_keys($row)), ',', '"', '');
        }

        fclose($out);
    }

    private static function html(string $name, array $head, iterable $rows): void
    {
        $cells = fn (array $row, string $tag) => '<tr>'.implode('', array_map(fn ($cell) => "<{$tag}>".e((string) $cell)."</{$tag}>", $row)).'</tr>';

        echo '<!doctype html><html><head><meta charset="utf-8"><title>'.e($name).'</title></head><body><table border="1">'.$cells($head, 'th');

        foreach ($rows as $row) {
            echo $cells($row, 'td');
        }

        echo '</table></body></html>';
    }

    /** The smallest workbook Excel opens: one sheet, text cells written in place. */
    private static function xlsx(array $head, iterable $rows): void
    {
        $clean = fn (string $text) => htmlspecialchars(preg_replace('/[^\x{9}\x{A}\x{D}\x{20}-\x{D7FF}\x{E000}-\x{FFFD}\x{10000}-\x{10FFFF}]/u', '', $text), ENT_XML1 | ENT_QUOTES);
        $sheet = '';

        foreach ([$head, ...$rows] as $row) {
            $sheet .= '<row>'.implode('', array_map(fn ($cell) => is_int($cell) || is_float($cell)
                ? "<c><v>{$cell}</v></c>"
                : '<c t="inlineStr"><is><t xml:space="preserve">'.$clean((string) $cell).'</t></is></c>', $row)).'</row>';
        }

        $xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
        $main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
        $relation = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
        $package = 'http://schemas.openxmlformats.org/package/2006';
        $type = 'application/vnd.openxmlformats-officedocument.spreadsheetml';

        $path = tempnam(sys_get_temp_dir(), 'xlsx');
        $zip = new ZipArchive;
        $zip->open($path, ZipArchive::OVERWRITE);
        $zip->addFromString('[Content_Types].xml', "{$xml}<Types xmlns=\"{$package}/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/><Override PartName=\"/xl/workbook.xml\" ContentType=\"{$type}.sheet.main+xml\"/><Override PartName=\"/xl/worksheets/sheet1.xml\" ContentType=\"{$type}.worksheet+xml\"/></Types>");
        $zip->addFromString('_rels/.rels', "{$xml}<Relationships xmlns=\"{$package}/relationships\"><Relationship Id=\"rId1\" Type=\"{$relation}/officeDocument\" Target=\"xl/workbook.xml\"/></Relationships>");
        $zip->addFromString('xl/workbook.xml', "{$xml}<workbook xmlns=\"{$main}\" xmlns:r=\"{$relation}\"><sheets><sheet name=\"Sheet1\" sheetId=\"1\" r:id=\"rId1\"/></sheets></workbook>");
        $zip->addFromString('xl/_rels/workbook.xml.rels', "{$xml}<Relationships xmlns=\"{$package}/relationships\"><Relationship Id=\"rId1\" Type=\"{$relation}/worksheet\" Target=\"worksheets/sheet1.xml\"/></Relationships>");
        $zip->addFromString('xl/worksheets/sheet1.xml', "{$xml}<worksheet xmlns=\"{$main}\"><sheetData>{$sheet}</sheetData></worksheet>");
        $zip->close();

        readfile($path);
        unlink($path);
    }
}
