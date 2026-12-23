<?php

namespace App\Lti;

use App\Grades\GradeBook;
use App\Models\Activity;
use App\Models\LtiTool;
use App\Models\User;
use App\Modules\Activities\GradeColumn;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Str;

/**
 * Scores an LTI 1.3 tool sends back (Assignment and Grade Services). The tool proves who it is with its own key, gets a
 * pass for an hour, and sends scores with that. Each activity is one line item.
 */
final class GradeService
{
    public const string READ = 'https://purl.imsglobal.org/spec/lti-ags/scope/lineitem.readonly';

    public const string SCORE = 'https://purl.imsglobal.org/spec/lti-ags/scope/score';

    private const int PASS_SECONDS = 3600;

    /** Seconds a clock may be off. */
    private const int CLOCK = 300;

    /** @return array<string, mixed> for the launch message */
    public static function claim(Activity $activity): array
    {
        return ['https://purl.imsglobal.org/spec/lti-ags/claim/endpoint' => ['scope' => [self::READ, self::SCORE], 'lineitem' => route('lti.lineitem', $activity->id)]];
    }

    /** Gives a pass to a tool that signed its request. */
    public function token(Request $request): JsonResponse
    {
        $text = fn (string $key) => is_string($value = $request->post($key)) ? $value : '';
        $tool = $this->tools()->where('client_id', (string) Keys::issuerOf($text('client_assertion')))->first();
        $claims = $tool ? Keys::read($text('client_assertion'), (string) $tool->public_key) : null;

        // One answer for every reason, so nobody can find out which part was right.
        if ($text('grant_type') !== 'client_credentials' || $text('client_assertion_type') !== 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer'
            || $claims === null || ! $this->isFresh($claims, $tool)) {
            return $this->error('invalid_client', 401);
        }

        $scopes = array_values(array_intersect([self::READ, self::SCORE], explode(' ', $text('scope'))));

        return $scopes === [] ? $this->error('invalid_scope', 400) : response()->json([
            'access_token' => Crypt::encryptString(json_encode(['grades_of_tool' => $tool->id, 'scopes' => $scopes, 'until' => now()->addSeconds(self::PASS_SECONDS)->timestamp], JSON_THROW_ON_ERROR)),
            'token_type' => 'Bearer',
            'expires_in' => self::PASS_SECONDS,
            'scope' => implode(' ', $scopes),
        ], headers: ['Cache-Control' => 'no-store']);
    }

    public function lineItem(Request $request, string $activity): JsonResponse
    {
        [$activity] = $this->open($request, $activity, self::READ);

        return response()->json([
            'id' => route('lti.lineitem', $activity->id),
            'label' => $activity->title,
            'scoreMaximum' => (float) GradeColumn::open($activity)->max_points,
            'resourceLinkId' => (string) $activity->id,
        ], headers: ['Content-Type' => 'application/vnd.ims.lis.v2.lineitem+json']);
    }

    public function score(Request $request, string $activity): JsonResponse
    {
        [$activity, $tool] = $this->open($request, $activity, self::SCORE);
        $sent = json_decode($request->getContent(), true);
        $sent = is_array($sent) ? $sent : [];
        $given = $sent['scoreGiven'] ?? null;
        $most = $sent['scoreMaximum'] ?? null;
        $time = is_string($sent['timestamp'] ?? null) ? rescue(fn () => Carbon::parse($sent['timestamp']), report: false) : null;

        if (! is_string($sent['userId'] ?? null) || $time === null || ! is_string($sent['gradingProgress'] ?? null)
            || ($given !== null && (! $this->isNumber($given) || $given < 0 || ! $this->isNumber($most) || $most <= 0))) {
            return $this->error('invalid_score', 400);
        }

        $student = $this->student($activity, $tool, $sent['userId']);

        if (! $student?->learnsIn($activity->course)) {
            return $this->error('unknown_user', 404);
        }

        // Not marked yet, so there is nothing to show.
        if ($sent['gradingProgress'] !== 'FullyGraded') {
            return response()->json();
        }

        $key = "lti-score:{$activity->id}:{$student->id}";

        // Scores may arrive in the wrong order. shortcut: remembered for a month, add a column when tools send later than that.
        if ($time->getTimestampMs() <= (int) Cache::get($key, 0)) {
            return $this->error('newer_score_exists', 409);
        }

        $item = GradeColumn::open($activity);
        $comment = is_string($sent['comment'] ?? null) ? Str::limit(trim(strip_tags($sent['comment'])), 5000) : '';
        // A tool may give extra points. The gradebook stops at the maximum.
        GradeBook::record($item, $student, $given === null ? null : round(min(1, $given / $most) * (float) $item->max_points, 2), $comment ?: null);
        Cache::put($key, $time->getTimestampMs(), now()->addMonth());

        return response()->json();
    }

    /** @return array{Activity, LtiTool} the activity, when the pass is good for it */
    private function open(Request $request, string $activity, string $scope): array
    {
        $pass = rescue(fn () => json_decode(Crypt::decryptString((string) $request->bearerToken()), true), report: false);
        $tool = is_array($pass) && isset($pass['grades_of_tool'], $pass['scopes'], $pass['until']) && $pass['until'] >= now()->timestamp
            ? $this->tools()->find($pass['grades_of_tool'])
            : null;

        abort_unless($tool !== null, $this->error('invalid_token', 401));
        abort_unless(in_array($scope, $pass['scopes'], true), $this->error('insufficient_scope', 403));

        $found = Activity::where('type', 'lti')->whereRelation('ltiActivity', 'lti_tool_id', $tool->id)->find((int) $activity);
        abort_unless($found?->course && Launch::tool($found)?->is($tool), $this->error('not_found', 404));

        return [$found, $tool];
    }

    /** @return Builder<LtiTool> */
    private function tools(): Builder
    {
        return LtiTool::where('version', '1.3')->where('is_enabled', true)->where('accepts_grades', true)->whereNotNull('public_key');
    }

    /** @param  array<string, mixed>  $claims */
    private function isFresh(array $claims, LtiTool $tool): bool
    {
        $now = now()->timestamp;
        $until = $claims['exp'] ?? null;
        $id = $claims['jti'] ?? null;

        return ($claims['iss'] ?? null) === $tool->client_id && ($claims['sub'] ?? null) === $tool->client_id
            && in_array(route('lti.token'), (array) ($claims['aud'] ?? []), true)
            && is_int($until) && $until > $now - self::CLOCK && $until <= $now + self::PASS_SECONDS + self::CLOCK
            && is_int($claims['iat'] ?? null) && $claims['iat'] <= $now + self::CLOCK
            && is_string($id) && $id !== ''
            // Each request works once, and is remembered for as long as it could be repeated.
            && Cache::add('lti-jti:'.$tool->id.':'.sha1($id), true, $until - $now + 2 * self::CLOCK);
    }

    /** shortcut: tries every student of the course, store the ids when a course has tens of thousands. */
    private function student(Activity $activity, LtiTool $tool, string $personId): ?User
    {
        return GradeBook::students($activity->course)->get()->first(fn (User $student) => hash_equals(Launch::personId($tool, $student), $personId));
    }

    private function isNumber(mixed $value): bool
    {
        return is_int($value) || is_float($value);
    }

    private function error(string $code, int $status): JsonResponse
    {
        return response()->json(['error' => $code], $status);
    }
}
