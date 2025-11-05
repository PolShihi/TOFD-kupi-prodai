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

describe("Marketplace Initialization and Listing Tests", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  const nftProgram = anchor.workspace.NftMinting as Program;
  const marketplaceProgram = anchor.workspace.Marketplace as Program;
  const authority = provider.wallet as anchor.Wallet;

  let treasury: Keypair;
  let collectionStatePDA: PublicKey;
  let marketplaceConfigPDA: PublicKey;
  let collectionMint: Keypair;

  before(async () => {
    treasury = Keypair.generate();
    collectionMint = Keypair.generate();

    
    [collectionStatePDA] = PublicKey.findProgramAddressSync(
      [Buffer.from("collection")],
      nftProgram.programId
    );

    [marketplaceConfigPDA] = PublicKey.findProgramAddressSync(
      [Buffer.from("marketplace")],
      marketplaceProgram.programId
    );

    const collectionTokenAccount = await getAssociatedTokenAddress(
      collectionMint.publicKey,
      authority.publicKey
    );

    try {
      const existing = await provider.connection.getAccountInfo(collectionStatePDA);
      if (!existing) {
        await nftProgram.methods
          .initializeCollection("Test Collection", "TC", "https://test.com")
          .accounts({
            collectionState: collectionStatePDA,
            authority: authority.publicKey,
            collectionMint: collectionMint.publicKey,
            collectionTokenAccount: collectionTokenAccount,
            tokenProgram: TOKEN_PROGRAM_ID,
            associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
            systemProgram: SystemProgram.programId,
          })
          .signers([collectionMint])
          .rpc();
      }
    } catch (e) {

    }
  });

  describe("TS3: Marketplace Initialization", () => {
    it("TS3.1: Initialize Marketplace (Happy Path)", async () => {
      const existingMarketplace = await provider.connection.getAccountInfo(marketplaceConfigPDA);
      
      if (!existingMarketplace) {
        await marketplaceProgram.methods
          .initializeMarketplace(250)
          .accounts({
            marketplaceConfig: marketplaceConfigPDA,
            authority: authority.publicKey,
            treasury: treasury.publicKey,
            systemProgram: SystemProgram.programId,
          })
          .rpc();
      }

      const config = await marketplaceProgram.account.marketplaceConfig.fetch(marketplaceConfigPDA);
      assert.ok(config.authority.equals(authority.publicKey));
      assert.equal(config.feeBasisPoints, 250);
    });

    it("TS3.3: Initialize Marketplace (Duplicate) - Should Fail", async () => {
      try {
        await marketplaceProgram.methods
          .initializeMarketplace(500)
          .accounts({
            marketplaceConfig: marketplaceConfigPDA,
            authority: authority.publicKey,
            treasury: treasury.publicKey,
            systemProgram: SystemProgram.programId,
          })
          .rpc();
        assert.fail("Should fail with duplicate");
      } catch (error) {
        assert.ok(error.toString().includes("already in use") || error.message.includes("0x0"));
      }
    });
  });

  describe("TS4: NFT Listing Lifecycle", () => {
    let sellerNftMint: Keypair;
    let sellerTokenAccount: PublicKey;
    let listingPDA: PublicKey;
    let escrowTokenAccount: PublicKey;

    before(async () => {
      sellerNftMint = Keypair.generate();
      sellerTokenAccount = await getAssociatedTokenAddress(
        sellerNftMint.publicKey,
        authority.publicKey
      );

      await nftProgram.methods
        .mintNft("NFT for Sale", "NFS", "https://arweave.net/sale", 500)
        .accounts({
          collectionState: collectionStatePDA,
          payer: authority.publicKey,
          creator: authority.publicKey,
          nftMint: sellerNftMint.publicKey,
          nftTokenAccount: sellerTokenAccount,
          tokenProgram: TOKEN_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([sellerNftMint])
        .rpc();

      [listingPDA] = PublicKey.findProgramAddressSync(
        [Buffer.from("listing"), sellerNftMint.publicKey.toBuffer()],
        marketplaceProgram.programId
      );

      escrowTokenAccount = await getAssociatedTokenAddress(
        sellerNftMint.publicKey,
        listingPDA,
        true
      );
    });

    it("TS4.1: List NFT (Happy Path)", async () => {
      const price = new BN(1 * LAMPORTS_PER_SOL);

      await marketplaceProgram.methods
        .listNft(price)
        .accounts({
          listing: listingPDA,
          seller: authority.publicKey,
          nftMint: sellerNftMint.publicKey,
          sellerNftAccount: sellerTokenAccount,
          escrowNftAccount: escrowTokenAccount,
          tokenProgram: TOKEN_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .rpc();

      const listing = await marketplaceProgram.account.listing.fetch(listingPDA);
      assert.ok(listing.seller.equals(authority.publicKey));
      assert.ok(listing.nftMint.equals(sellerNftMint.publicKey));
      assert.ok(listing.price.eq(price));

      const escrowAccount = await getAccount(provider.connection, escrowTokenAccount);
      assert.equal(escrowAccount.amount.toString(), "1");

      const sellerAccount = await getAccount(provider.connection, sellerTokenAccount);
      assert.equal(sellerAccount.amount.toString(), "0");
    });

    it("TS4.2: List NFT (Invalid Price) - Zero Price", async () => {
      const newNftMint = Keypair.generate();
      const tokenAccount = await getAssociatedTokenAddress(newNftMint.publicKey, authority.publicKey);

      await nftProgram.methods
        .mintNft("Test NFT", "TNFT", "https://test.com", 500)
        .accounts({
          collectionState: collectionStatePDA,
          payer: authority.publicKey,
          creator: authority.publicKey,
          nftMint: newNftMint.publicKey,
          nftTokenAccount: tokenAccount,
          tokenProgram: TOKEN_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([newNftMint])
        .rpc();

      const [newListingPDA] = PublicKey.findProgramAddressSync(
        [Buffer.from("listing"), newNftMint.publicKey.toBuffer()],
        marketplaceProgram.programId
      );
      const newEscrow = await getAssociatedTokenAddress(newNftMint.publicKey, newListingPDA, true);

      try {
        await marketplaceProgram.methods
          .listNft(new BN(0))
          .accounts({
            listing: newListingPDA,
            seller: authority.publicKey,
            nftMint: newNftMint.publicKey,
            sellerNftAccount: tokenAccount,
            escrowNftAccount: newEscrow,
            tokenProgram: TOKEN_PROGRAM_ID,
            associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
            systemProgram: SystemProgram.programId,
          })
          .rpc();
        assert.fail("Should fail with zero price");
      } catch (error) {
        assert.ok(error.logs?.some(log => log.includes("6000")) || error.message.includes("InvalidPrice"));
      }
    });

    it("TS4.5: List Multiple NFTs", async () => {
      const listings = [];

      for (let i = 0; i < 2; i++) {
        const nftMint = Keypair.generate();
        const tokenAccount = await getAssociatedTokenAddress(nftMint.publicKey, authority.publicKey);

        await nftProgram.methods
          .mintNft(`Multi NFT ${i}`, `MN${i}`, `https://test.com/${i}`, 500)
          .accounts({
            collectionState: collectionStatePDA,
            payer: authority.publicKey,
            creator: authority.publicKey,
            nftMint: nftMint.publicKey,
            nftTokenAccount: tokenAccount,
            tokenProgram: TOKEN_PROGRAM_ID,
            associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
            systemProgram: SystemProgram.programId,
          })
          .signers([nftMint])
          .rpc();

        const [listingPDA] = PublicKey.findProgramAddressSync(
          [Buffer.from("listing"), nftMint.publicKey.toBuffer()],
          marketplaceProgram.programId
        );
        const escrow = await getAssociatedTokenAddress(nftMint.publicKey, listingPDA, true);

        await marketplaceProgram.methods
          .listNft(new BN((i + 1) * LAMPORTS_PER_SOL))
          .accounts({
            listing: listingPDA,
            seller: authority.publicKey,
            nftMint: nftMint.publicKey,
            sellerNftAccount: tokenAccount,
            escrowNftAccount: escrow,
            tokenProgram: TOKEN_PROGRAM_ID,
            associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
            systemProgram: SystemProgram.programId,
          })
          .rpc();

        listings.push(listingPDA);
      }

      assert.equal(listings.length, 2);
    });
  });
});
