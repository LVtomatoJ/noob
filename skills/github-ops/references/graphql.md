# GraphQL calls that work

`gh api graphql` is allowed where per-item REST calls are not. Replace the words in capitals. A query costs about one
point; nested `first:` values multiply it, so ask only for what you read. Add `rateLimit{cost remaining}` to see the cost.
For more than 100 results ask for `pageInfo{hasNextPage endCursor}` and pass `after:"CURSOR"` in the next call.

## Review threads of a PR, with resolved state and inline comments
`gh pr view --json reviews,comments` leaves inline comments out.

```sh
gh api graphql -f query='{repository(owner:"OWNER",name:"REPO"){pullRequest(number:123){headRefOid
  reviewThreads(first:100){nodes{id isResolved isOutdated path line
    comments(first:20){nodes{author{login} body url}}}}}}}' \
  --jq '.data.repository.pullRequest.reviewThreads.nodes[]|select(.isResolved|not)'
```

## Several PRs in one call

```sh
gh api graphql -f query='{
  a:repository(owner:"OWNER",name:"REPO"){pullRequest(number:1){...f}}
  b:repository(owner:"OWNER",name:"OTHER"){pullRequest(number:2){...f}}
} fragment f on PullRequest{url state mergeable mergeStateStatus headRefOid
  commits(last:1){nodes{commit{statusCheckRollup{state}}}}}'
```

One PR that does not exist makes `gh` exit 1 and skip `--jq`. The other answers are still in the output, under `data`.

## One review with comments on lines
Pins the review to the commit you read. Keep the event `COMMENT`: every agent uses the owner's account, so `APPROVE` and
`REQUEST_CHANGES` would be the owner's own verdict. Get the PR id with `gh pr view 123 -R OWNER/REPO --json id --jq .id`,
write the file, then run `gh api graphql --input review.json`.

```json
{
  "query": "mutation($prId:ID!,$headSha:GitObjectID!,$text:String!,$lineNotes:[DraftPullRequestReviewThread!]){addPullRequestReview(input:{pullRequestId:$prId,commitOID:$headSha,event:COMMENT,body:$text,threads:$lineNotes}){pullRequestReview{url}}}",
  "variables": {
    "prId": "PR_ID",
    "headSha": "FULL_HEAD_SHA",
    "text": "Summary, what was run, signature line",
    "lineNotes": [{ "path": "src/a.ts", "line": 42, "side": "RIGHT", "body": "Finding" }]
  }
}
```

`line` counts in the new file (`side` `RIGHT`) or the old one (`LEFT`), and has to lie inside the diff; otherwise GitHub
refuses the whole review. `startLine` marks a range. A block fenced as `suggestion` in `body` becomes a one-click fix.

## Reply in a review thread
The thread id comes from the first query.

```sh
gh api graphql -F text=@reply.md -f threadId=THREAD_ID -f query='mutation($threadId:ID!,$text:String!){
  addPullRequestReviewThreadReply(input:{pullRequestReviewThreadId:$threadId,body:$text}){comment{url}}}'
```

## Is CI held for approval?

```sh
gh api graphql -f query='{repository(owner:"OWNER",name:"REPO"){pullRequest(number:123){
  commits(last:1){nodes{commit{checkSuites(first:50){nodes{status conclusion}}}}}}}}'
```

`ACTION_REQUIRED` as conclusion or `WAITING` as status means a maintainer has to start it.

## One file from a repository you have not cloned

```sh
gh api graphql -f query='{repository(owner:"OWNER",name:"REPO"){object(expression:"HEAD:path/to/file"){... on Blob{text}}}}' \
  --jq .data.repository.object.text
```
