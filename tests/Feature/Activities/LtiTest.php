<?php

namespace Tests\Feature\Activities;

use App\Activities\ActivityTypes;
use App\Grades\GradeBook;
use App\Livewire\Lti\ManageTools;
use App\Livewire\Lti\ToolView;
use App\Lti\GradeService;
use App\Lti\Launch;
use App\Lti\OAuth1;
use App\Models\Activity;
use App\Models\Course;
use App\Models\Grade;
use App\Models\LtiTool;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use Illuminate\Validation\ValidationException;
use Livewire\Livewire;

class LtiTest extends ActivitiesTestCase
{
    protected function setUp(): void
    {
        parent::setUp();

        Storage::fake('local');
    }

    /** @param  array<string, mixed>  $values */
    private function tool(array $values = []): LtiTool
    {
        return LtiTool::create($values + [
            'name' => 'Quiz maker', 'url' => 'https://tool.example/start?unit=1', 'version' => '1.1', 'consumer_key' => 'noodle', 'secret' => 'tool secret &+',
            'client_id' => fake()->unique()->regexify('[a-z0-9]{24}'), 'accepts_grades' => true,
        ]);
    }

    private function modern(): LtiTool
    {
        return $this->tool(['version' => '1.3', 'login_url' => 'https://tool.example/login', 'redirect_urls' => ['https://tool.example/back'], 'shares_name' => true]);
    }

    /** @param  array<string, mixed>  $settings */
    private function lti(LtiTool $tool, array $settings = [], array $fields = []): Activity
    {
        return $this->activity('lti', ['lti_tool_id' => $tool->id] + $settings, $fields);
    }

    /** @return array{0: string, 1: array<string, string>} the address and the fields of the form that is sent at once */
    private function sent(TestResponse $response): array
    {
        $response->assertOk();
        preg_match('/<form[^>]+action="([^"]+)"/', $response->getContent(), $action);
        preg_match_all('/<input type="hidden" name="([^"]+)" value="([^"]*)">/', $response->getContent(), $fields, PREG_SET_ORDER);

        return [html_entity_decode($action[1]), collect($fields)->mapWithKeys(fn (array $field) => [$field[1] => html_entity_decode($field[2], ENT_QUOTES)])->all()];
    }

    /** Sends a signed Basic Outcomes request the way a tool does. */
    private function outcome(LtiTool $tool, string $sourcedId, string $action = 'replaceResult', string $score = '0.8', array $oauth = [], string $secret = 'tool secret &+', ?string $signedBody = null): TestResponse
    {
        $result = $action === 'replaceResult' ? "<result><resultScore><language>en</language><textString>{$score}</textString></resultScore></result>" : '';
        $body = '<?xml version="1.0" encoding="UTF-8"?><imsx_POXEnvelopeRequest xmlns="http://www.imsglobal.org/services/ltiv1p1/xsd/imsoms_v1p0">'
            .'<imsx_POXHeader><imsx_POXRequestHeaderInfo><imsx_version>V1.0</imsx_version><imsx_messageIdentifier>42</imsx_messageIdentifier></imsx_POXRequestHeaderInfo></imsx_POXHeader>'
            ."<imsx_POXBody><{$action}Request><resultRecord><sourcedGUID><sourcedId>{$sourcedId}</sourcedId></sourcedGUID>{$result}</resultRecord></{$action}Request></imsx_POXBody></imsx_POXEnvelopeRequest>";
        $params = OAuth1::signed('POST', route('lti.outcomes'), $oauth + ['oauth_body_hash' => base64_encode(sha1($signedBody ?? $body, true))], $tool->consumer_key, $secret);
        $header = 'OAuth realm="",'.collect($params)->map(fn (string $value, string $key) => rawurlencode($key).'="'.rawurlencode($value).'"')->implode(',');

        return $this->call('POST', route('lti.outcomes'), server: ['HTTP_AUTHORIZATION' => $header, 'CONTENT_TYPE' => 'application/xml'], content: $body);
    }

    private function points(Activity $activity): ?float
    {
        $points = Grade::whereRelation('gradeItem', 'activity_id', $activity->id)->where('user_id', $this->student->id)->value('points');

        return $points === null ? null : (float) $points;
    }

    public function test_the_signature_follows_the_published_example(): void
    {
        // The example of the OAuth Core 1.0 specification, appendix A.5.
        $this->assertSame(
            'GET&http%3A%2F%2Fphotos.example.net%2Fphotos&file%3Dvacation.jpg%26oauth_consumer_key%3Ddpf43f3p2l4k3l03%26oauth_nonce%3Dkllo9940pd9333jh%26oauth_signature_method%3DHMAC-SHA1%26oauth_timestamp%3D1191242096%26oauth_token%3Dnnch734d00sl2jdk%26oauth_version%3D1.0%26size%3Doriginal',
            OAuth1::baseString('get', 'http://PHOTOS.example.net:80/photos?size=original', [
                'file' => 'vacation.jpg', 'oauth_consumer_key' => 'dpf43f3p2l4k3l03', 'oauth_token' => 'nnch734d00sl2jdk', 'oauth_nonce' => 'kllo9940pd9333jh',
                'oauth_timestamp' => '1191242096', 'oauth_signature_method' => 'HMAC-SHA1', 'oauth_version' => '1.0',
            ]),
        );
    }

    public function test_settings_only_take_tools_and_addresses_that_fit(): void
    {
        $type = ActivityTypes::get('lti');
        $tool = $this->tool();
        $activity = $this->lti($tool, ['url' => 'https://TOOL.example/unit/2', 'custom_params' => 'chapter=3', 'container' => 'window', 'max_points' => '20']);
        $this->assertEquals(['lti_tool_id' => $tool->id, 'url' => 'https://TOOL.example/unit/2', 'custom_params' => 'chapter=3', 'container' => 'window', 'max_points' => '20', 'pass_points' => ''], $type->load($activity));

        $foreign = $this->tool(['course_id' => Course::factory()->create()->id]);
        $off = $this->tool(['is_enabled' => false]);
        foreach ([['lti_tool_id' => ''], ['lti_tool_id' => $foreign->id], ['lti_tool_id' => $off->id], ['url' => 'https://evil.example/unit/2']] as $wrong) {
            try {
                $type->save($activity, $wrong + $type->load($activity));
                $this->fail('This must be refused.');
            } catch (ValidationException $e) {
                $this->assertSame(['settings.'.array_key_first($wrong)], array_keys($e->errors()));
            }
        }

        $this->actingAs($this->teacher)->get(route('activities.create', [$this->course, $activity->section_id, 'lti']))->assertOk()->assertSee('Quiz maker');

        $copy = Activity::factory()->for($this->course)->create(['type' => 'lti']);
        $type->duplicate($activity, $copy);
        $this->assertEquals($type->load($activity), $type->load($copy->fresh()));
    }

    public function test_an_lti_1_1_launch_is_signed_and_shares_only_what_is_allowed(): void
    {
        $tool = $this->tool(['custom_params' => "level=1\nTheme Name=sea"]);
        $activity = $this->lti($tool, ['custom_params' => 'level=2']);

        [$url, $fields] = $this->sent($this->actingAs($this->student)->get(route('lti.launch', $activity)));
        $signature = $fields['oauth_signature'];
        unset($fields['oauth_signature']);

        $this->assertSame('https://tool.example/start?unit=1', $url);
        $this->assertSame(OAuth1::signature('POST', $url, $fields, 'tool secret &+'), $signature);
        $this->assertSame(['basic-lti-launch-request', 'Learner', '2', 'sea', 'Marine biology'], [$fields['lti_message_type'], $fields['roles'], $fields['custom_level'], $fields['custom_theme_name'], $fields['context_title']]);
        $this->assertStringNotContainsString($this->student->email, json_encode($fields));
        $this->assertStringNotContainsString($this->student->name, json_encode($fields));
        $this->assertStringNotContainsString('tool secret', json_encode($fields));

        $tool->update(['shares_name' => true, 'shares_email' => true]);
        [, $fields] = $this->sent($this->get(route('lti.launch', $activity)));
        $this->assertSame([$this->student->name, $this->student->email], [$fields['lis_person_name_full'], $fields['lis_person_contact_email_primary']]);

        [, $staff] = $this->sent($this->actingAs($this->teacher)->get(route('lti.launch', $activity)));
        $this->assertSame('Instructor', $staff['roles']);
        $this->assertArrayNotHasKey('lis_result_sourcedid', $staff);
        $this->assertNotSame($fields['user_id'], $staff['user_id']);
    }

    public function test_a_tool_sends_a_score_back(): void
    {
        $tool = $this->tool();
        $activity = $this->lti($tool, ['max_points' => '20']);
        [, $fields] = $this->sent($this->actingAs($this->student)->get(route('lti.launch', $activity)));
        $id = $fields['lis_result_sourcedid'];
        auth()->logout();

        $this->outcome($tool, $id)->assertOk()->assertSee('<imsx_codeMajor>success', false)->assertSee('<imsx_messageRefIdentifier>42<', false);
        $this->assertSame(16.0, $this->points($activity));
        $this->outcome($tool, $id, 'readResult')->assertSee('<textString>0.8</textString>', false);
        $this->outcome($tool, $id, score: '1.2')->assertSee('failure');
        $this->assertSame(16.0, $this->points($activity));
        $this->outcome($tool, $id, 'deleteResult')->assertSee('success');
        $this->assertNull($this->points($activity));
        $this->outcome($tool, $id, 'inventResult')->assertSee('unsupported');
    }

    public function test_forged_and_repeated_scores_are_refused(): void
    {
        $tool = $this->tool();
        $activity = $this->lti($tool);
        $id = Launch::resultId($activity, $this->student);
        $other = $this->tool(['secret' => 'other']);

        $this->outcome($tool, $id, secret: 'guess')->assertUnauthorized();
        $this->outcome($tool, $id, signedBody: 'another body')->assertUnauthorized();
        $this->outcome($tool, $id, oauth: ['oauth_timestamp' => (string) now()->subHour()->timestamp])->assertUnauthorized();
        $this->outcome($tool, substr($id, 0, -1).'x')->assertUnauthorized();
        // Another tool cannot write here, not even with its own valid signature.
        $this->outcome($other, $id, secret: 'other')->assertUnauthorized();
        $this->post(route('lti.outcomes'))->assertUnauthorized();
        $this->call('POST', route('lti.outcomes'), content: '<!DOCTYPE a [<!ENTITY b SYSTEM "file:///etc/passwd">]><a>&b;</a>')->assertUnauthorized();
        $this->assertSame(0, Grade::count());

        $this->outcome($tool, $id, oauth: ['oauth_nonce' => 'once'])->assertOk();
        $this->outcome($tool, $id, score: '0.1', oauth: ['oauth_nonce' => 'once'])->assertUnauthorized();
        $this->assertSame(80.0, $this->points($activity));

        $tool->update(['accepts_grades' => false]);
        $this->outcome($tool, $id)->assertUnauthorized();
        $tool->update(['accepts_grades' => true]);
        $this->student->enrolments()->delete();
        $this->outcome($tool, $id, score: '0.1')->assertOk()->assertSee('failure');
        $this->assertSame(80.0, $this->points($activity));
    }

    public function test_an_lti_1_3_launch(): void
    {
        $tool = $this->modern();
        $activity = $this->lti($tool, ['custom_params' => 'chapter=3']);

        [$url, $start] = $this->sent($this->actingAs($this->student)->get(route('lti.launch', $activity)));
        $this->assertSame('https://tool.example/login', $url);
        $this->assertSame([$tool->client_id, 'https://tool.example/start?unit=1'], [$start['client_id'], $start['target_link_uri']]);

        // The tool sends the browser back, and our cookie may be missing.
        auth()->logout();
        $ask = [
            'scope' => 'openid', 'response_type' => 'id_token', 'response_mode' => 'form_post', 'prompt' => 'none', 'nonce' => 'n-1', 'state' => 's"1',
            'client_id' => $tool->client_id, 'redirect_uri' => 'https://tool.example/back', 'login_hint' => $start['login_hint'], 'lti_message_hint' => $start['lti_message_hint'],
        ];
        [$url, $back] = $this->sent($this->get(route('lti.auth', $ask)));
        $this->assertSame(['https://tool.example/back', 's"1'], [$url, $back['state']]);
        $this->sent($this->post(route('lti.auth'), $ask));

        // Check the message the way a tool does, with the published key.
        [$head, $body, $signature] = explode('.', $back['id_token']);
        $decode = fn (string $part): string => base64_decode(strtr($part, '-_', '+/'));
        $key = $this->get(route('lti.keys'))->assertOk()->assertJsonMissingPath('keys.0.d')->json('keys.0');
        $this->assertSame($key['kid'], json_decode($decode($head), true)['kid']);
        $this->assertSame(1, openssl_verify("{$head}.{$body}", $decode($signature), $this->pem($decode($key['n']), $decode($key['e'])), OPENSSL_ALGO_SHA256));

        $claims = json_decode($decode($body), true);
        $lti = 'https://purl.imsglobal.org/spec/lti/claim/';
        $this->assertSame([$start['iss'], $tool->client_id, 'n-1', $this->student->name], [$claims['iss'], $claims['aud'], $claims['nonce'], $claims['name']]);
        $this->assertArrayNotHasKey('email', $claims);
        $this->assertSame(['LtiResourceLinkRequest', '1.3.0', ['chapter' => '3'], ['http://purl.imsglobal.org/vocab/lis/v2/membership#Learner']], [$claims[$lti.'message_type'], $claims[$lti.'version'], $claims[$lti.'custom'], $claims[$lti.'roles']]);

        // Anything that is not as registered is refused.
        foreach ([['redirect_uri' => 'https://evil.example/back'], ['client_id' => 'other'], ['login_hint' => 'x'], ['nonce' => ''], ['response_mode' => 'query'], ['redirect_uri' => ['https://tool.example/back']]] as $wrong) {
            $this->get(route('lti.auth', $wrong + $ask))->assertStatus(400);
        }
        $activity->update(['is_visible' => false]);
        $this->get(route('lti.auth', $ask))->assertNotFound();
        $activity->update(['is_visible' => true]);
        $this->student->forceFill(['suspended_at' => now()])->save();
        $this->get(route('lti.auth', $ask))->assertNotFound();
        $this->student->forceFill(['suspended_at' => null])->save();
        $this->travel(6)->minutes();
        $this->get(route('lti.auth', $ask))->assertStatus(400);
    }

    /** A public key in PEM form from the two numbers of a JWK. */
    private function pem(string $n, string $e): string
    {
        $wrap = function (int $tag, string $value): string {
            $length = strlen($value);
            $size = $length < 128 ? chr($length) : (fn (string $bytes) => chr(0x80 | strlen($bytes)).$bytes)(ltrim(pack('N', $length), "\0"));

            return chr($tag).$size.$value;
        };
        $rsa = $wrap(0x30, $wrap(0x02, "\0".$n).$wrap(0x02, $e));
        $der = $wrap(0x30, hex2bin('300d06092a864886f70d0101010500').$wrap(0x03, "\0".$rsa));

        return "-----BEGIN PUBLIC KEY-----\n".chunk_split(base64_encode($der), 64, "\n").'-----END PUBLIC KEY-----';
    }

    /** @return array{0: string, 1: string} the private and the public half of a tool's key */
    private function keys(): array
    {
        static $keys;

        return $keys ??= (function () {
            $options = ['config' => app_path('Lti/openssl.cnf'), 'private_key_type' => OPENSSL_KEYTYPE_RSA, 'private_key_bits' => 2048];
            $key = openssl_pkey_new($options);
            openssl_pkey_export($key, $private, null, $options);

            return [$private, openssl_pkey_get_details($key)['key']];
        })();
    }

    /** Asks for a pass the way a tool does. */
    private function askPass(LtiTool $tool, array $claims = [], array $fields = [], ?string $key = null, string $alg = 'RS256'): TestResponse
    {
        $encode = fn (string $part) => rtrim(strtr(base64_encode($part), '+/', '-_'), '=');
        $body = $encode(json_encode(['alg' => $alg, 'typ' => 'JWT'])).'.'.$encode(json_encode($claims + [
            'iss' => $tool->client_id, 'sub' => $tool->client_id, 'aud' => route('lti.token'), 'iat' => now()->timestamp, 'exp' => now()->addMinutes(5)->timestamp, 'jti' => Str::random(),
        ]));
        $alg === 'RS256' ? openssl_sign($body, $signature, $key ?? $this->keys()[0], OPENSSL_ALGO_SHA256) : $signature = hash_hmac('sha256', $body, $this->keys()[1], true);

        return $this->post(route('lti.token'), $fields + [
            'grant_type' => 'client_credentials', 'client_assertion_type' => 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
            'client_assertion' => $body.'.'.$encode($signature), 'scope' => GradeService::READ.' '.GradeService::SCORE.' https://other.example/scope',
        ]);
    }

    public function test_an_lti_1_3_tool_sends_scores_back(): void
    {
        $tool = $this->modern();
        $tool->update(['public_key' => $this->keys()[1]]);
        $activity = $this->lti($tool, ['max_points' => '20']);
        $message = Launch::token($activity, $tool, $this->student, 'n');
        $claims = json_decode(base64_decode(strtr(explode('.', $message)[1], '-_', '+/')), true);
        $address = $claims['https://purl.imsglobal.org/spec/lti-ags/claim/endpoint']['lineitem'];

        $pass = $this->askPass($tool)->assertOk()->assertJson(['token_type' => 'Bearer', 'expires_in' => 3600, 'scope' => GradeService::READ.' '.GradeService::SCORE])->json('access_token');
        $this->withToken($pass)->getJson($address)->assertOk()->assertJson(['id' => $address, 'scoreMaximum' => 20, 'resourceLinkId' => (string) $activity->id]);
        $send = fn (array $score = [], ?string $with = null) => $this->withToken($with ?? $pass)->postJson("{$address}/scores", $score + [
            'userId' => $claims['sub'], 'timestamp' => now()->toIso8601ZuluString('millisecond'), 'scoreGiven' => 4, 'scoreMaximum' => 5, 'activityProgress' => 'Completed', 'gradingProgress' => 'FullyGraded',
        ]);

        $send(['gradingProgress' => 'PendingManual'])->assertOk();
        $this->assertNull($this->points($activity));
        $send(['comment' => '<b>Good</b>'])->assertOk();
        $this->assertSame(16.0, $this->points($activity));
        $this->assertSame('Good', Grade::sole()->feedback);
        // Late mail does not undo a newer score, and extra points stop at the maximum.
        $send(['timestamp' => now()->subMinute()->toIso8601String(), 'scoreGiven' => 1])->assertConflict();
        $this->travel(1)->minutes();
        $send(['scoreGiven' => 6])->assertOk();
        $this->assertSame(20.0, $this->points($activity));

        $this->travel(1)->minutes();
        foreach ([['userId' => 'nobody'], ['userId' => Launch::personId($tool, $this->teacher)]] as $wrong) {
            $send($wrong)->assertNotFound();
        }
        foreach ([['scoreGiven' => -1], ['scoreGiven' => '4'], ['scoreMaximum' => 0], ['scoreMaximum' => null], ['timestamp' => 'soon'], ['userId' => 7], ['gradingProgress' => null]] as $wrong) {
            $send($wrong)->assertStatus(400);
        }
        $this->assertSame(20.0, $this->points($activity));
        $send(['scoreGiven' => null, 'scoreMaximum' => null])->assertOk();
        $this->assertNull($this->points($activity));

        // The pass is only for this tool's activities, for what was asked, and for an hour.
        $other = $this->lti($this->tool(['version' => '1.3', 'public_key' => $this->keys()[1]]));
        $this->withToken($pass)->getJson(route('lti.lineitem', $other->id))->assertNotFound();
        $send(with: $this->askPass($tool, fields: ['scope' => GradeService::READ])->json('access_token'))->assertForbidden();
        $send(with: 'nonsense')->assertUnauthorized();
        $tool->update(['accepts_grades' => false]);
        $send()->assertUnauthorized();
        $tool->update(['accepts_grades' => true]);
        $this->travel(2)->hours();
        $send()->assertUnauthorized();
        $this->assertNull($this->points($activity));
    }

    public function test_a_pass_for_scores_needs_the_key_of_the_tool(): void
    {
        $tool = $this->modern();
        $tool->update(['public_key' => $this->keys()[1]]);
        $options = ['config' => app_path('Lti/openssl.cnf'), 'private_key_type' => OPENSSL_KEYTYPE_RSA, 'private_key_bits' => 2048];
        openssl_pkey_export(openssl_pkey_new($options), $stranger, null, $options);

        $this->askPass($tool, key: $stranger)->assertUnauthorized();
        // A public key is no secret, so it must not work as one.
        $this->askPass($tool, alg: 'HS256')->assertUnauthorized();
        $this->askPass($tool, fields: ['client_assertion' => 'a.b'])->assertUnauthorized();
        $this->askPass($tool, fields: ['client_assertion' => ['a']])->assertUnauthorized();
        $this->askPass($tool, fields: ['grant_type' => 'password'])->assertUnauthorized();
        foreach ([['aud' => 'https://other.example/token'], ['sub' => 'other'], ['exp' => now()->subHour()->timestamp], ['exp' => now()->addDay()->timestamp], ['jti' => '']] as $wrong) {
            $this->askPass($tool, $wrong)->assertUnauthorized();
        }
        $this->askPass($tool, fields: ['scope' => 'other'])->assertStatus(400);
        $this->askPass($tool, ['jti' => 'once'])->assertOk();
        $this->askPass($tool, ['jti' => 'once'])->assertUnauthorized();
        $tool->update(['is_enabled' => false]);
        $this->askPass($tool)->assertUnauthorized();
    }

    public function test_the_private_key_is_kept_encrypted_and_stays_the_same(): void
    {
        $first = $this->get(route('lti.keys'))->json();
        $this->assertStringNotContainsString('PRIVATE KEY', Storage::disk('local')->get('lti/key'));
        $this->assertSame($first, $this->get(route('lti.keys'))->json());
    }

    public function test_the_activity_page(): void
    {
        $tool = $this->tool(['shares_name' => true]);
        $activity = $this->lti($tool);
        $this->actingAs($this->student)->get(route('activities.show', $activity))->assertOk()
            ->assertSee(['It receives your name.', route('lti.launch', $activity)])->assertSeeHtml('sandbox="');

        $activity->ltiActivity->update(['container' => 'window']);
        Livewire::test(ToolView::class, ['activity' => $activity->fresh()])->assertSee('Open Quiz maker')->assertDontSeeHtml('<iframe');

        $tool->delete();
        $this->get(route('activities.show', $activity))->assertOk()->assertSee('This tool is not available in this course.');
        $this->get(route('lti.launch', $activity))->assertNotFound();
    }

    public function test_only_people_who_see_the_activity_can_launch(): void
    {
        $activity = $this->lti($this->tool());
        $this->get(route('lti.launch', $activity))->assertRedirect(route('login'));
        $this->actingAs(User::factory()->create())->get(route('lti.launch', $activity))->assertNotFound();
        $activity->update(['is_visible' => false]);
        $this->actingAs($this->student)->get(route('lti.launch', $activity))->assertNotFound();
        $page = Activity::factory()->for($this->course)->page()->create();
        $this->get(route('lti.launch', $page))->assertNotFound();
    }

    public function test_only_an_administrator_lets_a_course_tool_receive_names(): void
    {
        $form = fn (User $user) => Livewire::actingAs($user)->test(ManageTools::class, ['course' => $this->course]);
        $form($this->teacher)->call('add')->assertSee('Only an administrator can switch that on for a tool.')
            ->set('name', 'Mine')->set('url', 'https://mine.example/')->set('version', '1.1')->set('consumer_key', 'key')->set('secret', 'hush')
            ->set('shares_name', true)->set('shares_email', true)->call('save')->assertHasNoErrors();
        $tool = LtiTool::sole();
        $shares = fn () => [$tool->refresh()->shares_name, $tool->shares_email];
        $this->assertSame([false, false], $shares());

        $form(User::factory()->admin()->create())->call('edit', $tool->id)->set('shares_name', true)->call('save')->assertHasNoErrors();
        $this->assertSame([true, false], $shares());

        // The approval survives a new name, but not another address or a tool that came back switched off.
        $form($this->teacher)->call('edit', $tool->id)->set('name', 'Renamed')->set('shares_email', true)->call('save')->assertHasNoErrors();
        $this->assertSame([true, false], $shares());
        $form($this->teacher)->call('edit', $tool->id)->set('url', 'https://other.example/')->call('save')->assertHasNoErrors();
        $this->assertSame([false, false], $shares());
        $tool->update(['is_enabled' => false, 'shares_email' => true]);
        $form($this->teacher)->call('edit', $tool->id)->set('is_enabled', true)->call('save')->assertHasNoErrors();
        $this->assertSame([false, false], $shares());
    }

    public function test_a_tool_cannot_be_a_page_of_this_site(): void
    {
        $own = 'https://'.strtoupper(parse_url(Launch::issuer(), PHP_URL_HOST)).':8443/files/1';
        Livewire::actingAs(User::factory()->admin()->create())->test(ManageTools::class)->call('add')
            ->set('name', 'Trick')->set('url', $own)->set('login_url', $own)->set('redirects', $own)->call('save')->assertHasErrors(['url', 'login_url', 'redirects'])
            ->set('url', 'https://tool.example')->set('login_url', 'https://tool.example')->set('redirects', 'https://tool.example')->call('save')->assertHasNoErrors();
    }

    public function test_a_tool_without_grades_has_no_column_and_cannot_be_passed(): void
    {
        $tool = $this->tool();
        $activity = $this->lti($tool, ['max_points' => '20']);
        GradeBook::record(GradeBook::itemFor($activity), $this->student, 15);
        $silent = $this->tool(['accepts_grades' => false]);
        $type = ActivityTypes::get('lti');

        // Not by switching grades off for the tool, and not by choosing another tool.
        $off = fn () => Livewire::actingAs(User::factory()->admin()->create())->test(ManageTools::class)->call('edit', $tool->id)->set('accepts_grades', false)->call('save');
        $activity->update(['completion_rule' => 'passed']);
        $off()->assertHasErrors('accepts_grades')->assertSee('Change that first.');
        $activity->update(['completion_rule' => 'viewed']);
        $off()->assertHasNoErrors();
        foreach (['passed', 'graded'] as $rule) {
            $activity->update(['completion_rule' => $rule]);
            try {
                $type->save($activity->fresh(), ['lti_tool_id' => $silent->id] + $type->load($activity));
                $this->fail('Nobody could ever finish this.');
            } catch (ValidationException $e) {
                $this->assertSame(['completion_rule'], array_keys($e->errors()));
            }
        }

        $activity->update(['completion_rule' => 'viewed']);
        $type->save($activity->fresh(), ['lti_tool_id' => $silent->id] + $type->load($activity));
        $this->assertNull($activity->fresh()->gradeItem);

        // A score that comes in after the tool may send them again brings the column back.
        $silent->update(['accepts_grades' => true]);
        $this->outcome($silent, Launch::resultId($activity->fresh(), $this->student))->assertOk()->assertSee('success');
        $this->assertSame(16.0, $this->points($activity));
    }

    public function test_tools_are_managed_by_the_right_people(): void
    {
        $admin = User::factory()->admin()->create();
        $this->actingAs($this->teacher)->get(route('admin.lti-tools'))->assertForbidden();
        $this->actingAs($this->student)->get(route('courses.lti-tools', $this->course))->assertForbidden();

        $page = Livewire::actingAs($admin)->test(ManageTools::class)->call('add')
            ->set('name', 'Site tool')->set('url', 'javascript:alert(1)')->call('save')->assertHasErrors(['url', 'login_url', 'redirects'])
            ->set('url', 'https://tool.example/')->set('login_url', 'https://tool.example/login')->set('redirects', "https://tool.example/a\nnonsense")->call('save')->assertHasErrors('redirects')
            ->set('redirects', "https://tool.example/a\n\nhttps://tool.example/b ")->set('accepts_grades', true)->assertSee('Public key of the tool')->call('save')->assertHasErrors('public_key')
            ->set('public_key', $this->keys()[0])->call('save')->assertHasErrors('public_key')
            ->set('public_key', $this->keys()[1])->call('save')->assertHasNoErrors()->assertSee(['Site tool', 'Public keyset address', 'Access token address']);
        $site = LtiTool::sole();
        $this->assertSame([null, ['https://tool.example/a', 'https://tool.example/b'], 24], [$site->course_id, $site->redirect_urls, strlen($site->client_id)]);
        $this->actingAs($admin)->get(route('admin.lti-tools'))->assertOk();

        // A teacher adds one for this course, and cannot touch the site's.
        Livewire::actingAs($this->teacher)->test(ManageTools::class, ['course' => $this->course])->assertSee('Site tool')->call('edit', $site->id)->assertNotFound();
        $mine = Livewire::actingAs($this->teacher)->test(ManageTools::class, ['course' => $this->course])->call('add')
            ->set('name', 'Mine')->set('url', 'https://mine.example/')->set('version', '1.1')->call('save')->assertHasErrors(['consumer_key', 'secret'])
            ->set('consumer_key', 'key')->set('secret', 'hush hush')->set('accepts_grades', true)->call('save')->assertHasNoErrors();
        $tool = LtiTool::where('name', 'Mine')->sole();
        $this->assertSame([$this->course->id, 'hush hush', true], [$tool->course_id, $tool->secret, $tool->accepts_grades]);
        $mine->call('edit', $tool->id)->assertSee('A secret is saved.');
        $this->assertStringNotContainsString('hush', json_encode($mine->snapshot).$mine->html());
        $mine->set('name', 'Still mine')->call('save')->assertHasNoErrors();
        $this->assertSame('hush hush', $tool->fresh()->secret);
        $this->assertStringNotContainsString('hush', json_encode([DB::table('lti_tools')->get(), DB::table('audit_events')->get()]));
        $mine->call('delete', $tool->id);
        $this->assertSoftDeleted($tool);
        $this->get(route('courses.lti-tools', $this->course))->assertOk();

        $this->actingAs($admin);
        $page->call('delete', $site->id);
        $this->assertSame(0, LtiTool::count());
    }
}
