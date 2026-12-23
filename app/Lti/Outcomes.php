<?php

namespace App\Lti;

use App\Grades\GradeBook;
use App\Models\Activity;
use App\Models\LtiTool;
use App\Models\User;
use App\Modules\Activities\GradeColumn;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Str;
use SimpleXMLElement;

/**
 * Scores an LTI 1.1 tool sends back (Basic Outcomes). Every request is signed with the tool's secret and names a
 * student by the sealed id the launch gave out.
 */
class Outcomes
{
    /** Seconds a clock may be off, and so how long a used nonce must be remembered on both sides. */
    private const CLOCK = 300;

    public function __invoke(Request $request): Response
    {
        $body = $request->getContent();
        $message = $this->parse($body);
        $id = (string) ($message?->xpath('//*[local-name()="imsx_messageIdentifier"]')[0] ?? '');
        $action = $message?->xpath('/*/*[local-name()="imsx_POXBody"]/*')[0] ?? null;
        $ref = Launch::readResultId(trim((string) ($message?->xpath('//*[local-name()="sourcedId"]')[0] ?? '')));

        $tool = $ref ? LtiTool::where('is_enabled', true)->where('accepts_grades', true)->where('version', '1.1')->find($ref['tool']) : null;

        // One answer for every reason, so nobody can find out which part was right.
        if (! $tool || ! $this->isSigned($request, $body, $tool)) {
            return $this->reply($id, '', 'failure', 'The request could not be verified.', status: 401);
        }

        $activity = Activity::where('type', 'lti')->whereRelation('ltiActivity', 'lti_tool_id', $tool->id)->find($ref['activity']);
        $student = User::find($ref['user']);
        $name = Str::before((string) $action?->getName(), 'Request');

        if (! $activity || ! $student || ! Launch::tool($activity)?->is($tool) || ! $student->learnsIn($activity->course)) {
            return $this->reply($id, $name, 'failure', 'This student no longer takes part.');
        }

        $item = GradeColumn::open($activity);

        if ($name === 'readResult') {
            $grade = $item->grades()->where('user_id', $student->id)->first();
            $score = $grade?->activity_points === null ? '' : (string) round((float) $grade->activity_points / (float) $item->max_points, 4);

            return $this->reply($id, $name, 'success', 'Result read.', $score);
        }

        if ($name === 'deleteResult') {
            GradeBook::record($item, $student, null);

            return $this->reply($id, $name, 'success', 'Result deleted.');
        }

        if ($name !== 'replaceResult') {
            return $this->reply($id, $name, 'unsupported', 'This action is not supported.');
        }

        $score = trim((string) ($action->xpath('.//*[local-name()="textString"]')[0] ?? ''));

        if (! is_numeric($score) || (float) $score < 0 || (float) $score > 1) {
            return $this->reply($id, $name, 'failure', 'The score must be between 0 and 1.');
        }

        GradeBook::record($item, $student, round((float) $score * (float) $item->max_points, 2));

        return $this->reply($id, $name, 'success', 'Score saved.');
    }

    private function parse(string $body): ?SimpleXMLElement
    {
        // No document type: it is never needed here, and it is how XML attacks start.
        if ($body === '' || strlen($body) > 100_000 || stripos($body, '<!DOCTYPE') !== false) {
            return null;
        }

        $before = libxml_use_internal_errors(true);
        $message = simplexml_load_string($body, options: LIBXML_NONET);
        libxml_clear_errors();
        libxml_use_internal_errors($before);

        // Asked again of what was read, because UTF-16 or UTF-7 hides the word from the search above.
        return $message && dom_import_simplexml($message)->ownerDocument->doctype === null ? $message : null;
    }

    private function isSigned(Request $request, string $body, LtiTool $tool): bool
    {
        $header = (string) $request->header('Authorization');
        preg_match_all('/([a-z_]+)="([^"]*)"/i', Str::after($header, 'OAuth '), $found, PREG_SET_ORDER);
        $sent = collect($found)->mapWithKeys(fn (array $pair) => [strtolower($pair[1]) => rawurldecode($pair[2])])->except('realm')->all();
        $has = fn (string $key) => (string) ($sent[$key] ?? '');
        $signature = $has('oauth_signature');
        unset($sent['oauth_signature']);

        return str_starts_with($header, 'OAuth ')
            && filled($tool->consumer_key) && filled($tool->secret)
            && hash_equals((string) $tool->consumer_key, $has('oauth_consumer_key'))
            && $has('oauth_signature_method') === 'HMAC-SHA1'
            && ctype_digit($has('oauth_timestamp')) && abs(now()->timestamp - (int) $has('oauth_timestamp')) <= self::CLOCK
            && hash_equals(base64_encode(sha1($body, true)), $has('oauth_body_hash'))
            && hash_equals(OAuth1::signature('POST', route('lti.outcomes'), $sent, (string) $tool->secret), $signature)
            // Last, so a forged request cannot use up a real nonce.
            && $has('oauth_nonce') !== '' && Cache::add('lti-nonce:'.$tool->id.':'.sha1($has('oauth_nonce')), true, 3 * self::CLOCK);
    }

    private function reply(string $to, string $action, string $result, string $text, ?string $score = null, int $status = 200): Response
    {
        $inner = match (true) {
            $score !== null => '<readResultResponse><result><resultScore><language>en</language><textString>'.e($score).'</textString></resultScore></result></readResultResponse>',
            in_array($action, ['replaceResult', 'deleteResult'], true) => "<{$action}Response/>",
            default => '',
        };

        return response('<?xml version="1.0" encoding="UTF-8"?>'
            .'<imsx_POXEnvelopeResponse xmlns="http://www.imsglobal.org/services/ltiv1p1/xsd/imsoms_v1p0"><imsx_POXHeader><imsx_POXResponseHeaderInfo>'
            .'<imsx_version>V1.0</imsx_version><imsx_messageIdentifier>'.Str::uuid().'</imsx_messageIdentifier><imsx_statusInfo>'
            ."<imsx_codeMajor>{$result}</imsx_codeMajor><imsx_severity>status</imsx_severity><imsx_description>".e($text).'</imsx_description>'
            .'<imsx_messageRefIdentifier>'.e(Str::limit($to, 200, '')).'</imsx_messageRefIdentifier><imsx_operationRefIdentifier>'.e(Str::limit($action, 50, '')).'</imsx_operationRefIdentifier>'
            .'</imsx_statusInfo></imsx_POXResponseHeaderInfo></imsx_POXHeader><imsx_POXBody>'.$inner.'</imsx_POXBody></imsx_POXEnvelopeResponse>', $status, ['Content-Type' => 'application/xml']);
    }
}
