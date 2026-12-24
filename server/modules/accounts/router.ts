import { z } from 'zod'
import {
  acceptInvitationForm,
  agreeForm,
  calendarForm,
  changePasswordForm,
  codeForm,
  confirmPasswordForm,
  detailsForm,
  forgotPasswordForm,
  invitationLink,
  logInForm,
  passkeyForm,
  passkeyLogInForm,
  profileForm,
  requestForm,
  resetPasswordForm,
  signUpForm,
  verifyLink,
} from '../../../shared/accounts.ts'
import type { PersonContext } from '../../core/context.ts'
import { fieldErrors, refuse } from '../../core/errors.ts'
import { endSession, hasConfirmedPassword, keep } from '../../core/session.ts'
import { settings } from '../../core/settings.ts'
import { always, loggedIn, open, person, router } from '../../core/trpc.ts'
import { demandProof } from '../../core/visit.ts'
import { answerProblems, answersForForm, ownFields, saveAnswers, viewField } from './custom-fields.ts'
import { myRequests, openRequest } from './data-requests.ts'
import { addPasskey, logInWithPasskey, myPasskeys, newPasskeyOptions, passkeyOptions, removePasskey } from './passkeys.ts'
import { checkCurrentPassword, checkNewPassword, passwordRules, setPassword } from './passwords.ts'
import { agree, findReadable, listPending, readablePolicies } from './policies.ts'
import { browserSessions, calendarPreferences, logOutBrowser, profilePage, saveCalendarPreferences, saveProfile } from './profile.ts'
import { logIn, logInWithCode } from './sign-in.ts'
import {
  acceptInvitation,
  choosePassword,
  choosePasswordPage,
  forgotPassword,
  invitationPage,
  resendVerifyLink,
  resetPassword,
  sendMyPasswordLink,
  signUp,
  signUpPage,
  verifyEmail,
} from './sign-up.ts'
import { cancelTwoStep, confirmTwoStep, makeRecoveryCodes, showRecoveryCodes, startTwoStep, turnOffTwoStep, twoStepPage } from './two-step.ts'

/** Their own account, also while there is something left to do first, such as reading a policy. Not before they showed who they are. */
const own = loggedIn.use(async ({ ctx, next }) => {
  await demandProof(ctx)
  return next()
})

/** Setting up two steps is itself a way to show who they are, so only a password that must change comes before it. */
const twoStep = loggedIn.use(({ ctx, next }) => {
  if (ctx.user.must_change_password) refuse('Finish setting up your account first.')
  return next()
})
/** Asks for the password again when it was typed a while ago. The page then shows the form for confirmPassword. */
const confirmed = <Ctx extends PersonContext>(ctx: Ctx): void => {
  if (!hasConfirmedPassword(ctx)) refuse('Confirm your password first.')
}
const twoStepNow = twoStep.use(({ ctx, next }) => {
  confirmed(ctx)
  return next()
})
const ownNow = own.use(({ ctx, next }) => {
  confirmed(ctx)
  return next()
})

const byId = z.object({ id: z.number().int() })
const done = { ok: true } as const

export const accountsRouter = router({
  /* In and out */

  logInPage: always.query(async ({ ctx }) => ({ instructions: await settings.get(ctx, 'login_instructions'), waitsForCode: ctx.session?.data.login != null })),
  logIn: always.input(logInForm).mutation(({ ctx, input }) => logIn(ctx, input)),
  logInWithCode: always.input(codeForm).mutation(async ({ ctx, input }) => {
    await logInWithCode(ctx, input)
    return done
  }),
  /** What startAuthentication() of the browser needs. */
  passkeyOptions: always.mutation(({ ctx }) => passkeyOptions(ctx)),
  logInWithPasskey: always.input(passkeyLogInForm).mutation(async ({ ctx, input }) => {
    await logInWithPasskey(ctx, input.response, input.remember)
    return done
  }),
  logOut: always.mutation(async ({ ctx }) => {
    await endSession(ctx)
    return done
  }),

  /* A new account, a forgotten password */

  signUpPage: open.query(({ ctx }) => signUpPage(ctx)),
  signUp: open.input(signUpForm).mutation(async ({ ctx, input }) => {
    await signUp(ctx, input)
    return done
  }),
  verifyEmail: loggedIn.input(verifyLink).mutation(async ({ ctx, input }) => {
    await verifyEmail(ctx, input)
    return done
  }),
  resendVerifyLink: loggedIn.mutation(async ({ ctx }) => {
    await resendVerifyLink(ctx)
    return done
  }),
  forgotPassword: open.input(forgotPasswordForm).mutation(async ({ ctx, input }) => {
    await forgotPassword(ctx, input.email)
    return done
  }),
  /** What a new password must have, for the forms where nobody is logged in. */
  passwordRules: open.query(({ ctx }) => passwordRules(ctx)),
  resetPassword: open.input(resetPasswordForm).mutation(async ({ ctx, input }) => {
    await resetPassword(ctx, input)
    return done
  }),
  /** Null: the link does not work any more. */
  invitation: open.input(invitationLink).query(({ ctx, input }) => invitationPage(ctx, input)),
  acceptInvitation: open.input(acceptInvitationForm).mutation(async ({ ctx, input }) => {
    await acceptInvitation(ctx, input)
    return done
  }),

  /* Their password */

  confirmPassword: loggedIn.input(confirmPasswordForm).mutation(async ({ ctx, input }) => {
    await checkCurrentPassword(ctx, input.password, 'password')
    await keep(ctx, { confirmed_at: Date.now() })
    return done
  }),
  changePassword: own.input(changePasswordForm).mutation(async ({ ctx, input }) => {
    await checkCurrentPassword(ctx, input.current_password)
    await checkNewPassword(ctx, input.password)
    await setPassword(ctx, ctx.user.id, input.password, { own: true })
    return done
  }),
  /** The page where somebody goes when an administrator asked for a new password. */
  choosePasswordPage: loggedIn.query(({ ctx }) => choosePasswordPage(ctx)),
  choosePassword: loggedIn.input(changePasswordForm).mutation(async ({ ctx, input }) => {
    await choosePassword(ctx, input)
    return done
  }),
  /** Also logs out. */
  sendMyPasswordLink: loggedIn.mutation(async ({ ctx }) => {
    await sendMyPasswordLink(ctx)
    return done
  }),

  /* Two steps and passkeys. Everything but the pages asks for the password first. */

  twoStep: twoStep.query(({ ctx }) => twoStepPage(ctx)),
  startTwoStep: twoStepNow.mutation(async ({ ctx }) => {
    await startTwoStep(ctx)
    return done
  }),
  cancelTwoStep: twoStepNow.mutation(async ({ ctx }) => {
    await cancelTwoStep(ctx)
    return done
  }),
  confirmTwoStep: twoStepNow
    .input(z.object({ code: z.string().min(1, 'Fill in the code.').max(20) }))
    .mutation(async ({ ctx, input }) => ({ codes: await confirmTwoStep(ctx, input.code) })),
  showRecoveryCodes: twoStepNow.mutation(async ({ ctx }) => ({ codes: await showRecoveryCodes(ctx) })),
  makeRecoveryCodes: twoStepNow.mutation(async ({ ctx }) => ({ codes: await makeRecoveryCodes(ctx) })),
  turnOffTwoStep: twoStepNow.mutation(async ({ ctx }) => {
    await turnOffTwoStep(ctx)
    return done
  }),
  passkeys: own.query(async ({ ctx }) => ({ confirmed: hasConfirmedPassword(ctx), passkeys: await myPasskeys(ctx) })),
  newPasskeyOptions: ownNow.mutation(({ ctx }) => newPasskeyOptions(ctx)),
  addPasskey: ownNow.input(passkeyForm).mutation(async ({ ctx, input }) => {
    await addPasskey(ctx, input.name, input.response)
    return done
  }),
  removePasskey: ownNow.input(byId).mutation(async ({ ctx, input }) => {
    await removePasskey(ctx, input.id)
    return done
  }),

  /* Policies and details */

  policies: open.query(({ ctx }) => readablePolicies(ctx).execute()),
  policy: open.input(byId).query(({ ctx, input }) => findReadable(ctx, input.id)),
  pendingPolicies: own.query(({ ctx }) => listPending(ctx)),
  agree: own.input(agreeForm).mutation(async ({ ctx, input }) => {
    await agree(ctx, input)
    return done
  }),
  details: own.query(async ({ ctx }) => {
    const fields = await ownFields(ctx)
    return { fields: fields.map(viewField), custom: await answersForForm(ctx, ctx.user.id, fields) }
  }),
  saveDetails: own.input(detailsForm).mutation(async ({ ctx, input }) => {
    // Read again with every save, so an answer that only site staff may change is never written.
    const fields = (await ownFields(ctx)).filter((field) => !field.locked)
    if (fields.length === 0) refuse()
    const problems = await answerProblems(ctx, fields, input.custom, { strict: true, userId: ctx.user.id })
    if (Object.keys(problems).length > 0) fieldErrors(problems)
    await saveAnswers(ctx, ctx.user.id, fields, input.custom)
    return done
  }),

  /* Their data */

  requests: own.query(async ({ ctx }) => ({
    requests: await myRequests(ctx),
    contact: (await settings.get(ctx, 'privacy_contact_email')) ?? (await settings.get(ctx, 'support_email')),
  })),
  request: own.input(requestForm).mutation(async ({ ctx, input }) => {
    await openRequest(ctx, ctx.user.id, input)
    return done
  }),

  /* Settings */

  profile: own.query(({ ctx }) => profilePage(ctx)),
  saveProfile: own.input(profileForm).mutation(({ ctx, input }) => saveProfile(ctx, input)),
  calendarPreferences: person.query(({ ctx }) => calendarPreferences(ctx, ctx.user.id)),
  saveCalendarPreferences: person.input(calendarForm).mutation(async ({ ctx, input }) => {
    await saveCalendarPreferences(ctx, input)
    return done
  }),
  browsers: person.query(({ ctx }) => browserSessions(ctx)),
  logOutBrowser: person.input(z.object({ id: z.string().max(255) })).mutation(async ({ ctx, input }) => {
    await logOutBrowser(ctx, input.id)
    return done
  }),
})
