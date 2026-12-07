import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  GOOGLE_LOCATION_PRIMARY_RESOURCE,
  GOOGLE_REVIEW_PRIMARY_RESOURCE,
} from '#/shared/testing/google-provider-identifiers-v1'
import {
  GOOGLE_PROVIDER_ROUTE_CATALOGUE_VERSION,
  compileGoogleProviderRequest,
  type GoogleProviderRouteDescriptor,
} from './route-catalogue'

const bindCredential = (value: string) =>
  createHmac('sha256', 'test-binding-key').update(value).digest('hex')

describe('Google provider route catalogue', () => {
  it('compiles account discovery without accepting an origin, method, path, or arbitrary query', () => {
    const compiled = compileGoogleProviderRequest(
      {
        routeKey: 'account-management.accounts.list',
        accessToken: 'access-token',
        pageToken: 'next_page-1',
      },
      bindCredential,
    )

    expect(compiled.catalogueVersion).toBe(GOOGLE_PROVIDER_ROUTE_CATALOGUE_VERSION)
    expect(compiled.method).toBe('GET')
    expect(compiled.url).toBe(
      'https://mybusinessaccountmanagement.googleapis.com/v1/accounts?pageSize=20&pageToken=next_page-1',
    )
    expect(compiled.headers).toEqual({ authorization: 'Bearer access-token' })
    expect(compiled.admission.requestClass).toBe('discovery')
    expect(compiled.admission.requestBodySha256).toBeNull()
    expect(compiled.admission.credentialBinding).toBe(bindCredential('access-token'))
  })

  it('compiles location discovery with the exact read mask and encoded account suffix', () => {
    const compiled = compileGoogleProviderRequest(
      {
        routeKey: 'business-information.locations.list',
        accessToken: 'access-token',
        accountId: '123/unsafe',
      },
      bindCredential,
    )

    expect(compiled.url).toBe(
      'https://mybusinessbusinessinformation.googleapis.com/v1/accounts/123%2Funsafe/locations?pageSize=100&readMask=name%2Ctitle%2CstorefrontAddress%2Ccategories%2Cmetadata',
    )
    expect(compiled.method).toBe('GET')
  })

  it('compiles bounded Review list and targeted get routes', () => {
    const locationName = ['accounts', 'account-1', 'locations', 'location-1'].join('/')
    const reviewName = [locationName, 'reviews', 'review-1'].join('/')
    const list = compileGoogleProviderRequest(
      {
        routeKey: 'reviews.list',
        accessToken: 'access-token',
        locationName,
        pageToken: 'opaque-provider-page',
      },
      bindCredential,
    )
    expect(list.url).toBe(
      `https://mybusiness.googleapis.com/v4/${locationName}/reviews?pageSize=50&pageToken=opaque-provider-page`,
    )
    expect(list.method).toBe('GET')

    const get = compileGoogleProviderRequest(
      {
        routeKey: 'reviews.get',
        accessToken: 'access-token',
        reviewName,
      },
      bindCredential,
    )
    expect(get.url).toBe(`https://mybusiness.googleapis.com/v4/${reviewName}`)
    expect(get.method).toBe('GET')
    expect(get.admission.maxResponseBytes).toBe(64 * 1024)
  })

  it('compiles the newest-updated-first Review head read with an explicit orderBy', () => {
    const locationName = ['accounts', 'account-1', 'locations', 'location-1'].join('/')
    const head = compileGoogleProviderRequest(
      {
        routeKey: 'reviews.list',
        accessToken: 'access-token',
        locationName,
        orderBy: 'updateTime desc',
      },
      bindCredential,
    )
    expect(head.url).toBe(
      `https://mybusiness.googleapis.com/v4/${locationName}/reviews?pageSize=50&orderBy=updateTime+desc`,
    )
    expect(head.method).toBe('GET')
    expect(head.admission.quotaPolicyId).toBe('google-reviews-v1')
  })

  it('puts a review read on the priority lane only when its descriptor asks for it', () => {
    const locationName = GOOGLE_LOCATION_PRIMARY_RESOURCE
    const reviewName = GOOGLE_REVIEW_PRIMARY_RESOURCE
    const policyOf = (descriptor: GoogleProviderRouteDescriptor) =>
      compileGoogleProviderRequest(descriptor, bindCredential).admission.quotaPolicyId

    const get = { routeKey: 'reviews.get', accessToken: 'token', reviewName } as const
    const list = { routeKey: 'reviews.list', accessToken: 'token', locationName } as const
    expect(policyOf(get)).toBe('google-reviews-v1')
    expect(policyOf({ ...get, lane: 'priority' })).toBe('google-reviews-priority-v1')
    expect(policyOf(list)).toBe('google-reviews-v1')
    expect(policyOf({ ...list, lane: 'priority' })).toBe('google-reviews-priority-v1')
    // Same request, same binding: only the bucket it draws on differs.
    expect(
      compileGoogleProviderRequest({ ...get, lane: 'priority' }, bindCredential).url,
    ).toBe(compileGoogleProviderRequest(get, bindCredential).url)
  })

  it('refuses a lane it does not know, and a lane on a route that has none', () => {
    const reviewName = GOOGLE_REVIEW_PRIMARY_RESOURCE
    for (const descriptor of [
      { routeKey: 'reviews.get', accessToken: 'token', reviewName, lane: 'bulk' },
      {
        routeKey: 'reviews.reply',
        accessToken: 'token',
        reviewName,
        comment: 'Thank you.',
        lane: 'priority',
      },
    ] as never[]) {
      expect(() => compileGoogleProviderRequest(descriptor, bindCredential)).toThrow(
        'provider route input is invalid',
      )
    }
  })

  it('refuses any Review list ordering but the one the head read names', () => {
    const locationName = ['accounts', 'account-1', 'locations', 'location-1'].join('/')
    for (const orderBy of [
      'rating desc',
      'updateTime',
      'updateTime asc',
      '',
    ] as never[]) {
      expect(() =>
        compileGoogleProviderRequest(
          { routeKey: 'reviews.list', accessToken: 'token', locationName, orderBy },
          bindCredential,
        ),
      ).toThrow('provider route input is invalid')
    }
  })

  it('compiles the head read descriptor with its ordering and no other query key', () => {
    const locationName = ['accounts', 'account-1', 'locations', 'location-1'].join('/')
    const compiled = compileGoogleProviderRequest(
      {
        routeKey: 'reviews.list',
        accessToken: 'token',
        locationName,
        orderBy: 'updateTime desc',
        ...({ filter: 'rating=5' } as object),
      },
      bindCredential,
    )
    expect([...new URL(compiled.url).searchParams.keys()].sort()).toEqual([
      'orderBy',
      'pageSize',
    ])
  })

  it('compiles OAuth refresh and revoke as fixed form routes with bounded bodies', () => {
    const refresh = compileGoogleProviderRequest(
      {
        routeKey: 'oauth.token.refresh',
        refreshToken: 'refresh-token',
        clientId: 'client-id',
        clientSecret: 'client-secret',
      },
      bindCredential,
    )
    expect(refresh.url).toBe('https://oauth2.googleapis.com/token')
    expect(refresh.method).toBe('POST')
    if (refresh.body === null) throw new Error('expected refresh form body')
    expect(new TextDecoder().decode(refresh.body)).toBe(
      'refresh_token=refresh-token&client_id=client-id&client_secret=client-secret&grant_type=refresh_token',
    )
    expect(refresh.admission.requestClass).toBe('credential_refresh')
    expect(refresh.admission.credentialBinding).toBe(bindCredential('refresh-token'))

    const revoke = compileGoogleProviderRequest(
      { routeKey: 'oauth.revoke', token: 'access-token' },
      bindCredential,
    )
    expect(revoke.url).toBe('https://oauth2.googleapis.com/revoke')
    if (revoke.body === null) throw new Error('expected revoke form body')
    expect(new TextDecoder().decode(revoke.body)).toBe('token=access-token')
    expect(revoke.admission.requestClass).toBe('credential_cleanup')
  })

  it('compiles notification desired-state writes and authoritative readback as frozen routes', () => {
    const subscribe = compileGoogleProviderRequest(
      {
        routeKey: 'notifications.subscribe',
        accessToken: 'access-token',
        accountId: 'account-1',
        pubsubTopic: 'projects/repkey-project/topics/gbp-reviews',
        notificationTypes: ['NEW_REVIEW', 'UPDATED_REVIEW'],
      },
      bindCredential,
    )
    expect(subscribe.method).toBe('PATCH')
    expect(subscribe.url).toBe(
      'https://mybusinessnotifications.googleapis.com/v1/accounts/account-1/notificationSetting?updateMask=pubsubTopic%2CnotificationTypes',
    )
    expect(subscribe.headers).toEqual({
      authorization: 'Bearer access-token',
      'content-type': 'application/json',
    })
    expect(JSON.parse(new TextDecoder().decode(subscribe.body!))).toEqual({
      name: 'accounts/account-1/notificationSetting',
      pubsubTopic: 'projects/repkey-project/topics/gbp-reviews',
      notificationTypes: ['NEW_REVIEW', 'UPDATED_REVIEW'],
    })
    expect(subscribe.admission).toMatchObject({
      endpointClass: 'notifications',
      requestClass: 'notifications',
      quotaPolicyId: 'google-notifications-write-v1',
    })

    const unsubscribe = compileGoogleProviderRequest(
      {
        routeKey: 'notifications.unsubscribe',
        accessToken: 'access-token',
        accountId: 'account-1',
      },
      bindCredential,
    )
    expect(unsubscribe.method).toBe('PATCH')
    expect(unsubscribe.url).toBe(
      'https://mybusinessnotifications.googleapis.com/v1/accounts/account-1/notificationSetting?updateMask=pubsubTopic',
    )
    expect(JSON.parse(new TextDecoder().decode(unsubscribe.body!))).toEqual({
      name: 'accounts/account-1/notificationSetting',
      pubsubTopic: '',
    })

    const readback = compileGoogleProviderRequest(
      {
        routeKey: 'notifications.get',
        accessToken: 'access-token',
        accountId: 'account-1',
      },
      bindCredential,
    )
    expect(readback.method).toBe('GET')
    expect(readback.url).toBe(
      'https://mybusinessnotifications.googleapis.com/v1/accounts/account-1/notificationSetting',
    )
    expect(readback.body).toBeNull()
    expect(readback.admission.quotaPolicyId).toBe('google-notifications-read-v1')
  })

  it('rejects unsupported notification types and caller-shaped account/topic paths', () => {
    expect(() =>
      compileGoogleProviderRequest(
        {
          routeKey: 'notifications.subscribe',
          accessToken: 'access-token',
          accountId: '../account-1',
          pubsubTopic: 'projects/repkey-project/topics/gbp-reviews',
          notificationTypes: ['NEW_REVIEW'],
        },
        bindCredential,
      ),
    ).toThrow('provider route input is invalid')
    expect(() =>
      compileGoogleProviderRequest(
        {
          routeKey: 'notifications.subscribe',
          accessToken: 'access-token',
          accountId: 'account-1',
          pubsubTopic: 'https://attacker.invalid/topic',
          notificationTypes: ['NEW_REVIEW'],
        },
        bindCredential,
      ),
    ).toThrow('provider route input is invalid')
    expect(() =>
      compileGoogleProviderRequest(
        {
          routeKey: 'notifications.subscribe',
          accessToken: 'access-token',
          accountId: 'account-1',
          pubsubTopic: 'projects/repkey-project/topics/gbp-reviews',
          notificationTypes: ['LOCATION_STATE_CHANGE' as 'NEW_REVIEW'],
        },
        bindCredential,
      ),
    ).toThrow('provider route input is invalid')
  })

  describe('reviews.reply comment', () => {
    const reviewName = [
      'accounts',
      'account-1',
      'locations',
      'location-1',
      'reviews',
      'review-1',
    ].join('/')
    const compileReply = (comment: string) =>
      compileGoogleProviderRequest(
        { routeKey: 'reviews.reply', accessToken: 'access-token', reviewName, comment },
        bindCredential,
      )

    // Incident b129e390: a three-paragraph reply never reached Google because
    // the header/URL field rule refused its line feeds at compile time.
    it('compiles a multi-line comment and the JSON body round-trips the exact text', () => {
      const comment = 'Hi,\n\nThanks\tbye'
      const compiled = compileReply(comment)

      if (compiled.body === null) throw new Error('expected reply JSON body')
      expect(JSON.parse(new TextDecoder().decode(compiled.body))).toEqual({ comment })
      expect(compiled.method).toBe('PUT')
    })

    it('measures the comment in UTF-8 bytes: 2048 Cyrillic letters compile, 2049 do not', () => {
      expect(compileReply('Б'.repeat(2_048)).admission.requestBodyBytes).toBe(4_096 + 14)
      expect(() => compileReply('Б'.repeat(2_049))).toThrow(
        'provider route input is invalid',
      )
    })

    it('still refuses NUL, escape, delete, a lone surrogate and 4097 bytes', () => {
      for (const comment of [
        'Thanks\u0000',
        'Thanks\u001B[0m',
        'Thanks\u007F',
        'Thanks \uD83D',
        'x'.repeat(4_097),
        ' \n ',
      ]) {
        expect(() => compileReply(comment)).toThrow('provider route input is invalid')
      }
    })

    it('keeps refusing control characters in the header-bound access token', () => {
      expect(() =>
        compileGoogleProviderRequest(
          {
            routeKey: 'reviews.reply',
            accessToken: 'access\ntoken',
            reviewName,
            comment: 'Thanks',
          },
          bindCredential,
        ),
      ).toThrow('provider route input is invalid')
    })
  })

  it('rejects malformed route fields before constructing an upstream request', () => {
    expect(() =>
      compileGoogleProviderRequest(
        {
          routeKey: 'business-information.locations.list',
          accessToken: '',
          accountId: 'account-1',
        },
        bindCredential,
      ),
    ).toThrow('provider route input is invalid')
    expect(() =>
      compileGoogleProviderRequest(
        {
          routeKey: 'reviews.list',
          accessToken: 'token',
          locationName: '../locations/location-1',
          pageToken: undefined,
        },
        bindCredential,
      ),
    ).toThrow('provider route input is invalid')
  })
  it('maps a frozen route to the local TLS simulator without changing its path', () => {
    const compiled = compileGoogleProviderRequest(
      {
        routeKey: 'business-information.locations.list',
        accessToken: 'access-token',
        accountId: 'account-1',
      },
      bindCredential,
      {
        kind: 'local_sandbox',
        simulatorOrigin: 'https://google-provider-simulator:9443',
      },
    )

    expect(compiled.url).toBe(
      'https://google-provider-simulator:9443/v1/accounts/account-1/locations?pageSize=100&readMask=name%2Ctitle%2CstorefrontAddress%2Ccategories%2Cmetadata',
    )
    expect(compiled.admission.requestBindingSha256).toMatch(/^[a-f0-9]{64}$/)
  })

  it('rejects a malformed local simulator origin', () => {
    expect(() =>
      compileGoogleProviderRequest({ routeKey: 'oauth.jwks' }, bindCredential, {
        kind: 'local_sandbox',
        simulatorOrigin: 'http://google-provider-simulator:9443/path',
      }),
    ).toThrow('provider simulator origin is invalid')
  })

  it('compiles the frozen Performance route without caller-controlled metrics or query', () => {
    const compiled = compileGoogleProviderRequest(
      {
        routeKey: 'performance.fetch',
        accessToken: 'access-token',
        locationId: 'location/unsafe',
        startLocalDate: '2026-07-01',
        endLocalDate: '2026-07-31',
      },
      bindCredential,
    )

    const expectedMetrics = [
      'BUSINESS_IMPRESSIONS_DESKTOP_MAPS',
      'BUSINESS_IMPRESSIONS_DESKTOP_SEARCH',
      'BUSINESS_IMPRESSIONS_MOBILE_MAPS',
      'BUSINESS_IMPRESSIONS_MOBILE_SEARCH',
      'MESSAGING_CLICKS',
      'BUSINESS_DIRECTION_REQUESTS',
      'CALL_CLICKS',
      'WEBSITE_CLICKS',
      'BUSINESS_BOOKINGS',
      'BUSINESS_FOOD_MENU_CLICKS',
    ]
      .map((metric) => `dailyMetrics=${metric}`)
      .join('&')
    expect(compiled.url).toBe(
      `https://businessprofileperformance.googleapis.com/v1/locations/location%2Funsafe:fetchMultiDailyMetricsTimeSeries?${expectedMetrics}&dailyRange.startDate.year=2026&dailyRange.startDate.month=7&dailyRange.startDate.day=1&dailyRange.endDate.year=2026&dailyRange.endDate.month=7&dailyRange.endDate.day=31&prettyPrint=false`,
    )
    expect(compiled.method).toBe('GET')
    expect(compiled.headers).toEqual({ authorization: 'Bearer access-token' })
    expect(compiled.admission).toMatchObject({
      endpointClass: 'performance',
      requestClass: 'performance',
      maxResponseBytes: 5 * 1024 * 1024,
      quotaPolicyId: 'google-performance-read-v1',
    })
  })
  it('compiles the search keywords route with a one-month range and the page cap', () => {
    const compiled = compileGoogleProviderRequest(
      {
        routeKey: 'performance.keywords',
        accessToken: 'access-token',
        locationId: 'location/unsafe',
        month: '2026-10',
        pageToken: 'next page',
      },
      bindCredential,
    )

    expect(compiled.url).toBe(
      'https://businessprofileperformance.googleapis.com/v1/locations/location%2Funsafe/searchkeywords/impressions/monthly?monthlyRange.startMonth.year=2026&monthlyRange.startMonth.month=10&monthlyRange.endMonth.year=2026&monthlyRange.endMonth.month=10&pageSize=100&pageToken=next+page&prettyPrint=false',
    )
    expect(compiled.method).toBe('GET')
    expect(compiled.headers).toEqual({ authorization: 'Bearer access-token' })
    expect(compiled.admission).toMatchObject({
      endpointClass: 'performance',
      requestClass: 'performance',
      quotaPolicyId: 'google-performance-read-v1',
      catalogueVersion: '2026-12-01',
    })
  })

  it.each(['2026-13', '2026-00', '2026-1', '2026-10-01', 'October'])(
    'refuses the search keywords month %s',
    (month) => {
      expect(() =>
        compileGoogleProviderRequest(
          { routeKey: 'performance.keywords', accessToken: 't', locationId: 'l', month },
          bindCredential,
        ),
      ).toThrow('provider route input is invalid')
    },
  )

  it('refuses a Performance window longer than 360 days and accepts exactly 360', () => {
    const compile = (startLocalDate: string, endLocalDate: string) =>
      compileGoogleProviderRequest(
        {
          routeKey: 'performance.fetch',
          accessToken: 'access-token',
          locationId: 'location-1',
          startLocalDate,
          endLocalDate,
        },
        bindCredential,
      )
    expect(() => compile('2026-01-01', '2026-12-26')).not.toThrow()
    expect(() => compile('2026-01-01', '2026-12-27')).toThrow(
      'provider route input is invalid',
    )
  })
})
