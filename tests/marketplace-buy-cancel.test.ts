import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { BN } from "bn.js";
import { PublicKey, Keypair, LAMPORTS_PER_SOL, SystemProgram } from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  ASSOCIATED_TOKEN_PROGRAM_ID,
  getAssociatedTokenAddress,
  getAccount,
} from "@solana/spl-token";
import { assert } from "chai";

describe("Marketplace Buy and Cancel Tests", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  const nftProgram = anchor.workspace.NftMinting as Program;
  const marketplaceProgram = anchor.workspace.Marketplace as Program;
  const authority = provider.wallet as anchor.Wallet;

  let buyer: Keypair;
  let treasury: Keypair;
  let collectionStatePDA: PublicKey;
  let marketplaceConfigPDA: PublicKey;

  before(async () => {
    buyer = Keypair.generate();
    treasury = Keypair.generate();

    try {
      const sig1 = await provider.connection.requestAirdrop(buyer.publicKey, 3 * LAMPORTS_PER_SOL);
      await provider.connection.confirmTransaction(sig1);
    } catch (e) {
      console.log("Airdrop failed, buyer may need manual funding");
    }

    [collectionStatePDA] = PublicKey.findProgramAddressSync(
      [Buffer.from("collection")],
      nftProgram.programId
    );

    [marketplaceConfigPDA] = PublicKey.findProgramAddressSync(
      [Buffer.from("marketplace")],
      marketplaceProgram.programId
    );
  });

  describe("TS5: NFT Purchase Lifecycle", () => {
    let nftMint: Keypair;
    let sellerTokenAccount: PublicKey;
    let buyerTokenAccount: PublicKey;
    let listingPDA: PublicKey;
    let escrowTokenAccount: PublicKey;

    beforeEach(async () => {
      nftMint = Keypair.generate();
      sellerTokenAccount = await getAssociatedTokenAddress(nftMint.publicKey, authority.publicKey);
      buyerTokenAccount = await getAssociatedTokenAddress(nftMint.publicKey, buyer.publicKey);

      await nftProgram.methods
        .mintNft("Buy Test NFT", "BTN", "https://test.com", 500)
        .accounts({
          collectionState: collectionStatePDA,
          payer: authority.publicKey,
          creator: authority.publicKey,
          nftMint: nftMint.publicKey,
          nftTokenAccount: sellerTokenAccount,
          tokenProgram: TOKEN_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([nftMint])
        .rpc();

      [listingPDA] = PublicKey.findProgramAddressSync(
        [Buffer.from("listing"), nftMint.publicKey.toBuffer()],
        marketplaceProgram.programId
      );
      escrowTokenAccount = await getAssociatedTokenAddress(nftMint.publicKey, listingPDA, true);

      await marketplaceProgram.methods
        .listNft(new BN(1 * LAMPORTS_PER_SOL))
        .accounts({
          listing: listingPDA,
          seller: authority.publicKey,
          nftMint: nftMint.publicKey,
          sellerNftAccount: sellerTokenAccount,
          escrowNftAccount: escrowTokenAccount,
          tokenProgram: TOKEN_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .rpc();
    });

    it("TS5.1: Buy NFT (Happy Path)", async () => {
      const buyerBalanceBefore = await provider.connection.getBalance(buyer.publicKey);
      const sellerBalanceBefore = await provider.connection.getBalance(authority.publicKey);
      const treasuryBalanceBefore = await provider.connection.getBalance(treasury.publicKey);

      await marketplaceProgram.methods
        .buyNft()
        .accounts({
          marketplaceConfig: marketplaceConfigPDA,
          listing: listingPDA,
          buyer: buyer.publicKey,
          seller: authority.publicKey,
          treasury: treasury.publicKey,
          nftMint: nftMint.publicKey,
          escrowNftAccount: escrowTokenAccount,
          buyerNftAccount: buyerTokenAccount,
          tokenProgram: TOKEN_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([buyer])
        .rpc();

      const buyerBalanceAfter = await provider.connection.getBalance(buyer.publicKey);
      const sellerBalanceAfter = await provider.connection.getBalance(authority.publicKey);
      const treasuryBalanceAfter = await provider.connection.getBalance(treasury.publicKey);

      const expectedFee = 0.025 * LAMPORTS_PER_SOL;
      const expectedSellerProceeds = 0.975 * LAMPORTS_PER_SOL;

      assert.ok(buyerBalanceBefore - buyerBalanceAfter >= LAMPORTS_PER_SOL);
      assert.equal(sellerBalanceAfter - sellerBalanceBefore, expectedSellerProceeds);
      assert.equal(treasuryBalanceAfter - treasuryBalanceBefore, expectedFee);

      const buyerAccount = await getAccount(provider.connection, buyerTokenAccount);
      assert.equal(buyerAccount.amount.toString(), "1");

      const listingInfo = await provider.connection.getAccountInfo(listingPDA);
      assert.isNull(listingInfo);
    });

    it("TS5.2: Buy NFT (Self Purchase) - Should Fail", async () => {
      const selfNft = Keypair.generate();
      const selfToken = await getAssociatedTokenAddress(selfNft.publicKey, authority.publicKey);

      await nftProgram.methods
        .mintNft("Self Buy", "SB", "https://test.com", 500)
        .accounts({
          collectionState: collectionStatePDA,
          payer: authority.publicKey,
          creator: authority.publicKey,
          nftMint: selfNft.publicKey,
          nftTokenAccount: selfToken,
          tokenProgram: TOKEN_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([selfNft])
        .rpc();

      const [selfListing] = PublicKey.findProgramAddressSync(
        [Buffer.from("listing"), selfNft.publicKey.toBuffer()],
        marketplaceProgram.programId
      );
      const selfEscrow = await getAssociatedTokenAddress(selfNft.publicKey, selfListing, true);

      await marketplaceProgram.methods
        .listNft(new BN(1 * LAMPORTS_PER_SOL))
        .accounts({
          listing: selfListing,
          seller: authority.publicKey,
          nftMint: selfNft.publicKey,
          sellerNftAccount: selfToken,
          escrowNftAccount: selfEscrow,
          tokenProgram: TOKEN_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .rpc();

      try {
        await marketplaceProgram.methods
          .buyNft()
          .accounts({
            marketplaceConfig: marketplaceConfigPDA,
            listing: selfListing,
            buyer: authority.publicKey,
            seller: authority.publicKey,
            treasury: treasury.publicKey,
            nftMint: selfNft.publicKey,
            escrowNftAccount: selfEscrow,
            buyerNftAccount: selfToken,
            tokenProgram: TOKEN_PROGRAM_ID,
            associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
            systemProgram: SystemProgram.programId,
          })
          .rpc();
        assert.fail("Should fail buying own NFT");
      } catch (error) {
        assert.ok(error.logs?.some(log => log.includes("6002")) || error.message.includes("CannotBuyOwnNFT"));
      }
    });
  });

  describe("TS6: NFT Listing Cancellation", () => {
    let cancelNft: Keypair;
    let cancelToken: PublicKey;
    let cancelListing: PublicKey;
    let cancelEscrow: PublicKey;

    beforeEach(async () => {
      cancelNft = Keypair.generate();
      cancelToken = await getAssociatedTokenAddress(cancelNft.publicKey, authority.publicKey);

      await nftProgram.methods
        .mintNft("Cancel Test", "CT", "https://test.com", 500)
        .accounts({
          collectionState: collectionStatePDA,
          payer: authority.publicKey,
          creator: authority.publicKey,
          nftMint: cancelNft.publicKey,
          nftTokenAccount: cancelToken,
          tokenProgram: TOKEN_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([cancelNft])
        .rpc();

      [cancelListing] = PublicKey.findProgramAddressSync(
        [Buffer.from("listing"), cancelNft.publicKey.toBuffer()],
        marketplaceProgram.programId
      );
      cancelEscrow = await getAssociatedTokenAddress(cancelNft.publicKey, cancelListing, true);

      await marketplaceProgram.methods
        .listNft(new BN(1 * LAMPORTS_PER_SOL))
        .accounts({
          listing: cancelListing,
          seller: authority.publicKey,
          nftMint: cancelNft.publicKey,
          sellerNftAccount: cancelToken,
          escrowNftAccount: cancelEscrow,
          tokenProgram: TOKEN_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .rpc();
    });

    it("TS6.1: Cancel Listing (Happy Path)", async () => {
      await marketplaceProgram.methods
        .cancelListing()
        .accounts({
          listing: cancelListing,
          seller: authority.publicKey,
          nftMint: cancelNft.publicKey,
          escrowNftAccount: cancelEscrow,
          sellerNftAccount: cancelToken,
          tokenProgram: TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .rpc();

      const sellerAccount = await getAccount(provider.connection, cancelToken);
      assert.equal(sellerAccount.amount.toString(), "1");

      const listingInfo = await provider.connection.getAccountInfo(cancelListing);
      assert.isNull(listingInfo);
    });

    it("TS6.2: Cancel Listing (Not Owner) - Should Fail", async () => {
      const notOwner = Keypair.generate();
      const sig = await provider.connection.requestAirdrop(notOwner.publicKey, 1 * LAMPORTS_PER_SOL);
      await provider.connection.confirmTransaction(sig);

      const notOwnerToken = await getAssociatedTokenAddress(cancelNft.publicKey, notOwner.publicKey);

      try {
        await marketplaceProgram.methods
          .cancelListing()
          .accounts({
            listing: cancelListing,
            seller: notOwner.publicKey,
            nftMint: cancelNft.publicKey,
            escrowNftAccount: cancelEscrow,
            sellerNftAccount: notOwnerToken,
            tokenProgram: TOKEN_PROGRAM_ID,
            systemProgram: SystemProgram.programId,
          })
          .signers([notOwner])
          .rpc();
        assert.fail("Should fail - not owner");
      } catch (error) {
        assert.ok(error.message.includes("ConstraintHasOne") || error.message.includes("6001"));
      }
    });
  });
});
