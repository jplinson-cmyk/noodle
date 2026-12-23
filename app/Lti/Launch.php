<?php

namespace App\Lti;

use App\Models\Activity;
use App\Models\LtiTool;
use App\Models\User;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Str;

/** The messages that open a tool for one person. A tool only learns the name and e-mail address when it is allowed to. */
final class Launch
{
    /** This site is one installation, so every tool has the same deployment. */
    public const DEPLOYMENT = '1';

    /** Seconds between opening a tool and the tool asking who it is for. */
    private const HINT_SECONDS = 300;

    private const ROLES = 'http://purl.imsglobal.org/vocab/lis/v2/membership#';

    private const CLAIM = 'https://purl.imsglobal.org/spec/lti/claim/';

    /** The tool of this activity, if it may still be used here. */
    public static function tool(Activity $activity): ?LtiTool
    {
        $id = $activity->ltiActivity?->lti_tool_id;

        return $id === null ? null : LtiTool::usableIn($activity->course)->find($id);
    }

    /**
     * The form the browser sends first.
     *
     * @return array{url: string, fields: array<string, string>}
     */
    public static function form(Activity $activity, LtiTool $tool, User $user): array
    {
        $url = self::url($activity, $tool);

        if ($tool->version === '1.1') {
            return ['url' => $url, 'fields' => OAuth1::signed('POST', $url, self::plain($activity, $tool, $user), (string) $tool->consumer_key, (string) $tool->secret)];
        }

        return ['url' => (string) $tool->login_url, 'fields' => [
            'iss' => self::issuer(),
            'target_link_uri' => $url,
            'client_id' => $tool->client_id,
            'lti_deployment_id' => self::DEPLOYMENT,
            // The tool sends this back. It says who is opening what, because the browser may not send our cookie from inside a frame.
            'login_hint' => Crypt::encryptString(json_encode([
                'user' => $user->id, 'activity' => $activity->id, 'client' => $tool->client_id, 'until' => now()->addSeconds(self::HINT_SECONDS)->timestamp,
            ], JSON_THROW_ON_ERROR)),
            'lti_message_hint' => (string) $activity->id,
        ]];
    }

    /** The signed LTI 1.3 message. */
    public static function token(Activity $activity, LtiTool $tool, User $user, string $nonce): string
    {
        $now = now()->timestamp;
        $course = $activity->course;

        return Keys::sign([
            'iss' => self::issuer(),
            'aud' => $tool->client_id,
            'sub' => self::personId($tool, $user),
            'iat' => $now,
            'exp' => $now + 300,
            'nonce' => $nonce,
            ...$tool->shares_name ? ['name' => $user->name, 'given_name' => self::names($user)[0], 'family_name' => self::names($user)[1]] : [],
            ...$tool->shares_email ? ['email' => $user->email] : [],
            self::CLAIM.'message_type' => 'LtiResourceLinkRequest',
            self::CLAIM.'version' => '1.3.0',
            self::CLAIM.'deployment_id' => self::DEPLOYMENT,
            self::CLAIM.'target_link_uri' => self::url($activity, $tool),
            self::CLAIM.'resource_link' => ['id' => (string) $activity->id, 'title' => $activity->title, 'description' => self::intro($activity)],
            self::CLAIM.'roles' => [self::ROLES.self::role($activity, $user)],
            self::CLAIM.'context' => ['id' => (string) $course->id, 'label' => (string) $course->code, 'title' => $course->title, 'type' => ['http://purl.imsglobal.org/vocab/lis/v2/course#CourseSection']],
            self::CLAIM.'launch_presentation' => ['locale' => app()->getLocale(), 'document_target' => self::container($activity, $tool) === 'embed' ? 'iframe' : 'window', 'return_url' => route('activities.show', $activity)],
            self::CLAIM.'tool_platform' => ['guid' => (string) parse_url(self::issuer(), PHP_URL_HOST), 'name' => config('app.name'), 'product_family_code' => 'noodle'],
            ...($custom = self::custom($activity, $tool)) ? [self::CLAIM.'custom' => $custom] : [],
            ...$tool->accepts_grades && $tool->public_key ? GradeService::claim($activity) : [],
        ]);
    }

    /** The activity's own address, unless a changed backup or a moved tool left one that the settings form would refuse. */
    public static function url(Activity $activity, LtiTool $tool): string
    {
        $url = (string) $activity->ltiActivity->url;

        return self::staysWith($tool, $url) ? $url : $tool->url;
    }

    /** The tool's secret signs whatever is opened, so it must stay with the tool's own site. */
    public static function staysWith(LtiTool $tool, string $url): bool
    {
        return Str::isUrl($url, ['http', 'https'])
            && strcasecmp((string) parse_url($url, PHP_URL_HOST), (string) parse_url($tool->url, PHP_URL_HOST)) === 0;
    }

    /** embed, window or same */
    public static function container(Activity $activity, LtiTool $tool): string
    {
        return $activity->ltiActivity->container === 'default' ? $tool->container : $activity->ltiActivity->container;
    }

    public static function issuer(): string
    {
        return rtrim(url('/'), '/');
    }

    /** Says which student a returned score is for. Short, because many tools keep it in a small field. */
    public static function resultId(Activity $activity, User $student): string
    {
        $id = "{$activity->id}.{$activity->ltiActivity->lti_tool_id}.{$student->id}";

        return $id.'.'.self::seal('result', $id);
    }

    /** @return ?array{activity: int, tool: int, user: int} */
    public static function readResultId(string $value): ?array
    {
        if (! preg_match('/^((\d{1,18})\.(\d{1,18})\.(\d{1,18}))\.([0-9a-f]{40})$/D', $value, $found) || ! hash_equals(self::seal('result', $found[1]), $found[5])) {
            return null;
        }

        return ['activity' => (int) $found[2], 'tool' => (int) $found[3], 'user' => (int) $found[4]];
    }

    /** @return ?array{user: int, activity: int, client: string} */
    public static function readHint(string $value): ?array
    {
        $hint = rescue(fn () => json_decode(Crypt::decryptString($value), true), report: false);

        return is_array($hint) && isset($hint['user'], $hint['activity'], $hint['client'], $hint['until']) && $hint['until'] >= now()->timestamp ? $hint : null;
    }

    /** "name=value" on each line. @return array<string, string> */
    public static function parseCustom(?string $text): array
    {
        return collect(preg_split('/\R/', (string) $text))
            ->map(fn (string $line) => array_map(trim(...), explode('=', $line, 2)))
            ->filter(fn (array $pair) => count($pair) === 2 && $pair[0] !== '')
            ->mapWithKeys(fn (array $pair) => [$pair[0] => $pair[1]])->all();
    }

    /** @return array<string, string> the LTI 1.1 message */
    private static function plain(Activity $activity, LtiTool $tool, User $user): array
    {
        $course = $activity->course;
        $custom = collect(self::custom($activity, $tool))->mapWithKeys(fn (string $value, string $name) => ['custom_'.preg_replace('/[^a-z0-9]/', '_', Str::lower($name)) => $value]);
        [$first, $last] = self::names($user);
        $role = self::role($activity, $user);

        return [
            'lti_message_type' => 'basic-lti-launch-request',
            'lti_version' => 'LTI-1p0',
            'resource_link_id' => (string) $activity->id,
            'resource_link_title' => $activity->title,
            'resource_link_description' => self::intro($activity),
            'user_id' => self::personId($tool, $user),
            'roles' => $role === 'TeachingAssistant' ? 'urn:lti:role:ims/lis/TeachingAssistant' : $role,
            'context_id' => (string) $course->id,
            'context_label' => (string) $course->code,
            'context_title' => $course->title,
            'context_type' => 'CourseSection',
            'launch_presentation_locale' => app()->getLocale(),
            'launch_presentation_document_target' => self::container($activity, $tool) === 'embed' ? 'iframe' : 'window',
            'launch_presentation_return_url' => route('activities.show', $activity),
            'tool_consumer_info_product_family_code' => 'noodle',
            'tool_consumer_instance_guid' => (string) parse_url(self::issuer(), PHP_URL_HOST),
            'tool_consumer_instance_name' => (string) config('app.name'),
            ...$tool->shares_name ? ['lis_person_name_full' => $user->name, 'lis_person_name_given' => $first, 'lis_person_name_family' => $last] : [],
            ...$tool->shares_email ? ['lis_person_contact_email_primary' => $user->email] : [],
            // Only a student's own launch can bring a score back.
            ...$tool->accepts_grades && $role === 'Learner' ? ['lis_outcome_service_url' => route('lti.outcomes'), 'lis_result_sourcedid' => self::resultId($activity, $user)] : [],
            ...$custom,
        ];
    }

    /** @return array<string, string> the tool's own values, changed or extended by the activity's */
    private static function custom(Activity $activity, LtiTool $tool): array
    {
        return self::parseCustom($activity->ltiActivity->custom_params) + self::parseCustom($tool->custom_params);
    }

    private static function role(Activity $activity, User $user): string
    {
        return match (true) {
            $user->canTeach($activity->course) => 'Instructor',
            $user->canMark($activity->course) => 'TeachingAssistant',
            default => 'Learner',
        };
    }

    /** The same for one tool every time, and different for each tool, so tools cannot compare notes. */
    public static function personId(LtiTool $tool, User $user): string
    {
        return self::seal('person', "{$tool->id}.{$user->id}");
    }

    /** @return array{0: string, 1: string} */
    private static function names(User $user): array
    {
        return [Str::before($user->name, ' '), Str::contains($user->name, ' ') ? Str::after($user->name, ' ') : ''];
    }

    private static function intro(Activity $activity): string
    {
        return Str::limit(Str::squish(strip_tags((string) $activity->intro)), 500);
    }

    private static function seal(string $purpose, string $value): string
    {
        return substr(hash_hmac('sha256', "lti-{$purpose}:{$value}", (string) config('app.key')), 0, 40);
    }
}
